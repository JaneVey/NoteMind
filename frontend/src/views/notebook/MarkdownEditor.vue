<template>
  <div ref="hostRef" class="markdown-editor" />
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { EditorState, StateEffect, StateField, type Text } from '@codemirror/state'
import {
  autocompletion,
  completionStatus,
  startCompletion,
  type Completion,
  type CompletionContext,
  type CompletionResult,
} from '@codemirror/autocomplete'
import {
  Decoration,
  EditorView,
  drawSelection,
  dropCursor,
  keymap,
  placeholder,
  type DecorationSet,
  type ViewUpdate,
} from '@codemirror/view'
import {
  defaultKeymap,
  history,
  historyKeymap,
  indentWithTab,
  redo,
  redoDepth,
  undo,
  undoDepth,
} from '@codemirror/commands'
import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language'
import { tags } from '@lezer/highlight'
import { useToast } from '@/composables/useToast'
import { useImageStore } from '@/stores/imageStore'
import { isValidTable, parseBlocks } from '@/utils/markdownBlocks'
import type { EditorFormatState, LinkCandidate } from './types'
import { fenceLineDecorations, livePreview, refreshPreview } from './livePreview'

/**
 * 基于 CodeMirror 6 的 Markdown 编辑器。
 *
 * <p>文档本身就是 Markdown 源码，没有 HTML ↔ Markdown 的往返，
 * 因此撤销栈、输入法、选区都由 CodeMirror 自己保证。
 * 渲染交给 `livePreview`：光标所在的块显示原文，其余块整块渲染。
 *
 * <p>工具栏通过 `runCommand` 操作文本，不再用 execCommand。
 */

const props = defineProps<{
  modelValue: string
  linkCandidates?: LinkCandidate[]
  /** 当前笔记标题：`[[标题#` 时用来判断是不是指向本篇 */
  noteTitle?: string
}>()

const emit = defineEmits<{
  'update:modelValue': [string]
  change: []
  'update:formatState': [state: EditorFormatState]
  'open-note-link': [target: string]
  /** 点了正文里的 #标签，页面据此打开搜索 */
  'search-tag': [tag: string]
  /** 光标是否落在表格格子里；为 true 时工具栏要禁掉"插入" */
  'cell-editing': [editing: boolean]
}>()

const hostRef = ref<HTMLElement | null>(null)
const toast = useToast()
const imageStore = useImageStore()
let view: EditorView | null = null
/** 外部改内容（切笔记、AI 写回）时压住 update 回调，避免回环 */
let applyingExternal = false

const markdownHighlight = HighlightStyle.define([
  { tag: tags.heading1, fontWeight: '700', fontSize: '1.55em' },
  { tag: tags.heading2, fontWeight: '700', fontSize: '1.32em' },
  { tag: tags.heading3, fontWeight: '700', fontSize: '1.16em' },
  { tag: [tags.heading4, tags.heading5, tags.heading6], fontWeight: '700' },
  { tag: tags.strong, fontWeight: '700' },
  { tag: tags.emphasis, fontStyle: 'italic' },
  { tag: tags.strikethrough, textDecoration: 'line-through' },
  { tag: tags.link, color: '#247456', textDecoration: 'underline' },
  { tag: tags.url, color: '#247456' },
  { tag: tags.monospace, fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace', background: '#f4f4f5' },
  { tag: tags.quote, color: '#71717a', fontStyle: 'italic' },
  { tag: [tags.processingInstruction, tags.contentSeparator, tags.meta], color: '#b0b0b4' },
])

const editorTheme = EditorView.theme({
  '&': { fontSize: '15px', color: '#27272a', backgroundColor: '#ffffff' },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': { fontFamily: 'inherit', lineHeight: '1.85' },
  '.cm-content': { padding: '0', fontFamily: 'inherit', caretColor: '#247456' },
  '.cm-line': { padding: '0' },
  '.cm-cursor': { borderLeftColor: '#247456', borderLeftWidth: '2px' },
  '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, ::selection': {
    backgroundColor: '#d6efe3 !important',
  },
}, { dark: false })

/**
 * 收起补全时替换掉光标后面已有的收尾符号。
 *
 * <p>不能用结果里的 `to` 去扩范围：CodeMirror 拿 `from..to` 当过滤词，
 * 扩到 `]]` 后面会让标签匹配失败、列表直接不出现。放到 apply 里改文档。
 */
function applyLinkCompletion(view: EditorView, name: string, from: number, to: number): void {
  const line = view.state.doc.lineAt(to)
  const rest = view.state.sliceDoc(to, line.to)
  const close = rest.indexOf(']]')
  if (close < 0) {
    const insert = `${name}]]`
    view.dispatch({ changes: { from, to, insert }, selection: { anchor: from + insert.length } })
    return
  }
  // 已经有闭合：只替换到竖线（或闭合）之前，]] 和别名 / 宽度原样保留
  const pipe = rest.slice(0, close).indexOf('|')
  const end = pipe >= 0 ? to + pipe : to + close
  view.dispatch({ changes: { from, to: end, insert: name }, selection: { anchor: from + name.length } })
}

/** `[[#` 之后补当前文档里的标题 */
function headingCompletion(context: CompletionContext, from: number): CompletionResult | null {
  const headings: string[] = []
  for (const line of context.state.doc.toString().split('\n')) {
    const match = line.match(/^\s{0,3}#{1,6}\s+(.*?)\s*$/)
    if (!match) continue
    const text = match[1].trim()
    if (text && !headings.includes(text)) headings.push(text)
  }
  if (!headings.length) return null
  const options: Completion[] = headings.map((text) => ({
    label: text,
    detail: '标题',
    apply: (view: EditorView, _completion: Completion, start: number, end: number) =>
      applyLinkCompletion(view, text, start, end),
  }))
  return { from, options, filter: true }
}

/** `[[` 补笔记、`![[` 补图片；选中即补上收尾的 `]]` */
function wikiCompletion(context: CompletionContext): CompletionResult | null {
  // `[^` 是脚注：列出已有的定义，再给一个「新建」
  const footnote = context.matchBefore(/\[\^[^\]\s]*/)
  if (footnote) return footnoteCompletion(context, footnote)

  // 先判 `![[`：它也满足 `[[` 的模式，顺序反了会把 `!` 留在原地
  const embed = context.matchBefore(/!\[\[[^\[\]\n]*/)
  if (embed) {
    const options = imageStore.images.map((image) => ({
      label: image.name,
      detail: '图片',
      apply: (view: EditorView, _completion: Completion, from: number, to: number) =>
        applyLinkCompletion(view, image.name, from, to),
    }))
    return { from: embed.from + 3, options, filter: true }
  }

  const before = context.matchBefore(/\[\[[^\]\n]*/)
  if (!before) return null
  const typed = context.state.sliceDoc(before.from + 2, before.to)

  // 打出 `#` 之后改成补当前笔记的标题；别的笔记的标题拿不到，直接不补
  const hashIndex = typed.indexOf('#')
  if (hashIndex >= 0) {
    const notePart = typed.slice(0, hashIndex).trim()
    if (notePart && notePart !== (props.noteTitle ?? '').trim()) return null
    return headingCompletion(context, before.from + 2 + hashIndex + 1)
  }

  // 光标已经在 `|` 后面写别名了，不再补笔记名
  if (typed.includes('|')) return null
  const options = (props.linkCandidates ?? []).map((candidate) => ({
    label: candidate.title,
    // 没有文件夹路径时标成「笔记」，和 `[[#` 的「标题」候选区分开
    detail: candidate.path || '笔记',
    apply: (view: EditorView, _completion: Completion, from: number, to: number) =>
      applyLinkCompletion(view, candidate.title, from, to),
  }))
  return { from: before.from + 2, options, filter: true }
}

/** 下一个可用的脚注序号：扫描全文所有 `[^x]`，取数字最大值加一 */
function nextFootnoteId(text: string): string {
  let max = 0
  text.replace(/\[\^([^\]\s]+)\]/g, (_match, id: string) => {
    const value = Number.parseInt(id, 10)
    if (Number.isFinite(value)) max = Math.max(max, value)
    return ''
  })
  return String(max + 1)
}

/** 脚注补齐时吃掉光标后面已有的 `]`（或半截 id） */
function footnoteEnd(doc: Text, pos: number): number {
  const line = doc.lineAt(pos)
  const rest = doc.sliceString(pos, line.to)
  const stop = rest.search(/[\]\s\[]/)
  return stop >= 0 && rest[stop] === ']' ? pos + stop + 1 : pos
}

function applyFootnoteReference(view: EditorView, from: number, to: number, id: string): void {
  const end = footnoteEnd(view.state.doc, to)
  const insert = `[^${id}]`
  view.dispatch({
    changes: { from, to: end, insert },
    selection: { anchor: from + insert.length },
  })
}

/**
 * 新建脚注：光标处补上引用，文末追加定义并把光标移过去。
 *
 * <p>光标正好在文末时两个改动会接在同一点上，CodeMirror 不允许重叠，
 * 所以那一支合并成一次替换。
 */
function insertNewFootnote(view: EditorView, from: number, to: number, id: string): void {
  const reference = `[^${id}]`
  const doc = view.state.doc
  const end = footnoteEnd(doc, to)
  const text = doc.toString()
  const separator = text.endsWith('\n\n') ? '' : text.endsWith('\n') ? '\n' : '\n\n'
  const definition = `${separator}[^${id}]: `

  if (end >= doc.length) {
    view.dispatch({
      changes: { from, to: end, insert: reference + definition },
      selection: { anchor: from + reference.length + definition.length },
    })
    return
  }

  view.dispatch({
    changes: [
      { from, to: end, insert: reference },
      { from: doc.length, insert: definition },
    ],
  })
  const anchor = view.state.doc.length
  view.dispatch({
    selection: { anchor },
    effects: EditorView.scrollIntoView(anchor, { y: 'nearest' }),
  })
}

/** 脚注补全：先给「新建」，再列已有的定义 */
function footnoteCompletion(
  context: CompletionContext,
  match: { from: number; to: number },
): CompletionResult {
  const doc = context.state.doc.toString()
  const definitions: { id: string; text: string }[] = []
  const seen = new Set<string>()
  for (const line of doc.split('\n')) {
    const definition = line.match(/^\[\^([^\]\s]+)\]:[ \t]*(.*)$/)
    if (!definition || seen.has(definition[1])) continue
    seen.add(definition[1])
    definitions.push({ id: definition[1], text: definition[2] })
  }

  const next = nextFootnoteId(doc)
  const options: Completion[] = [{
    label: `[^${next}]`,
    detail: '新建脚注',
    // 默认按标签排序，给新建项加权才能排在已有脚注前面
    boost: 99,
    apply: (view, _completion, from, to) => insertNewFootnote(view, from, to, next),
  }]

  for (const definition of definitions) {
    const excerpt = definition.text.length > 24
      ? `${definition.text.slice(0, 24)}…`
      : definition.text || '空脚注'
    options.push({
      label: `[^${definition.id}]`,
      detail: excerpt,
      apply: (view: EditorView, _completion: Completion, from: number, to: number) =>
        applyFootnoteReference(view, from, to, definition.id),
    })
  }

  // from 落在 `[` 上：输入 `[^1` 时按整段过滤，标签都以 `[^` 开头
  return { from: match.from, options, filter: true }
}

/** 跳转后的临时高亮：给命中的那一行套一个闪烁类，由 {@link scrollAndFlash} 清掉 */
const flashLineEffect = StateEffect.define<number | null>()

const flashLineField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, transaction) {
    for (const effect of transaction.effects) {
      if (!effect.is(flashLineEffect)) continue
      if (effect.value === null) return Decoration.none
      const line = transaction.state.doc.lineAt(effect.value)
      return Decoration.set([Decoration.line({ class: 'cm-flash-line' }).range(line.from)])
    }
    return value
  },
  provide: (field) => EditorView.decorations.from(field),
})

let flashTimer: number | null = null

/** 把光标放到目标位置、滚到可见处，并让那一行闪两下 */
function scrollAndFlash(editor: EditorView, pos: number): void {
  editor.dispatch({
    selection: { anchor: pos },
    effects: [
      EditorView.scrollIntoView(pos, { y: 'start', yMargin: 60 }),
      flashLineEffect.of(pos),
    ],
  })
  editor.focus()
  if (flashTimer !== null) window.clearTimeout(flashTimer)
  flashTimer = window.setTimeout(() => {
    flashTimer = null
    if (view) view.dispatch({ effects: flashLineEffect.of(null) })
  }, 1700)
}

onMounted(() => {
  const state = EditorState.create({
    doc: props.modelValue,
    extensions: [
      history(),
      drawSelection(),
      dropCursor(),
      EditorView.lineWrapping,
      EditorView.contentAttributes.of({ spellcheck: 'false', 'aria-label': '笔记正文' }),
      markdown({ base: markdownLanguage }),
      syntaxHighlighting(markdownHighlight),
      autocompletion({ override: [wikiCompletion] }),
      livePreview,
      flashLineField,
      fenceLineDecorations,
      keymap.of([...defaultKeymap, ...historyKeymap, indentWithTab]),
      placeholder('开始记录你的想法...'),
      editorTheme,
      EditorView.updateListener.of(onUpdate),
      EditorView.domEventHandlers({
        paste: onPaste,
        drop: onDrop,
        mousedown: onEditorMouseDown,
      }),
    ],
  })
  view = new EditorView({ state, parent: hostRef.value as HTMLElement })
  hostRef.value?.addEventListener('nm:open-link', onOpenLink)
  hostRef.value?.addEventListener('nm:scroll-anchor', onScrollAnchor)
  hostRef.value?.addEventListener('nm:search-tag', onSearchTag)
  hostRef.value?.addEventListener('focusin', onFocusIn)
  hostRef.value?.addEventListener('focusout', onFocusOut)
  emitFormatState()

  // 图片清单异步到货，拿到之后要重渲染一次，否则 ![[图片]] 还是「找不到」
  void imageStore.ensureLoaded()
})

// 清单变化（上传、改名、删除）后，让所有块重新渲染一遍
watch(() => imageStore.version, () => {
  view?.dispatch({ effects: refreshPreview.of(null) })
})

onBeforeUnmount(() => {
  closeHighlightPalette()
  hostRef.value?.removeEventListener('nm:open-link', onOpenLink)
  hostRef.value?.removeEventListener('nm:scroll-anchor', onScrollAnchor)
  hostRef.value?.removeEventListener('nm:search-tag', onSearchTag)
  hostRef.value?.removeEventListener('focusin', onFocusIn)
  hostRef.value?.removeEventListener('focusout', onFocusOut)
  view?.destroy()
  view = null
})

/** 渲染块里的内部链接由 `livePreview` 转成自定义事件冒泡上来 */
function onOpenLink(event: Event): void {
  const target = (event as CustomEvent<string>).detail
  if (target) emit('open-note-link', target)
}

/** `[[#标题]]` 这类同篇锚点，在编辑区里直接定位 */
function onScrollAnchor(event: Event): void {
  const anchor = (event as CustomEvent<string>).detail
  if (anchor) scrollToAnchor(anchor)
}

function onSearchTag(event: Event): void {
  const tag = (event as CustomEvent<string>).detail
  if (tag) emit('search-tag', tag)
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * 按标题文本或 `^块id` 定位。找不到就什么都不做，不打断当前编辑。
 *
 * <p>写法和 `livePreview` 的块 id 规则一致：块 id 是行尾的 ` ^id`。
 */
function scrollToAnchor(anchor: string): void {
  if (!view) return
  const text = anchor.trim().replace(/^\^/, '')
  if (!text) return
  const doc = view.state.doc

  for (let number = 1; number <= doc.lines; number += 1) {
    const line = doc.line(number)
    if (!new RegExp(`(?:^|[ \\t])\\^${escapeRegExp(text)}[ \\t]*$`).test(line.text)) continue
    scrollAndFlash(view, line.from + Math.max(0, line.text.lastIndexOf(`^${text}`)))
    return
  }

  for (let number = 1; number <= doc.lines; number += 1) {
    const line = doc.line(number)
    const match = line.text.match(/^\s{0,3}#{1,6}\s+(.*)$/)
    if (!match || match[1].trim() !== text) continue
    scrollAndFlash(view, line.from + (line.text.length - match[1].length))
    return
  }
}

/** 光标进到表格格子里时，工具栏要禁掉"插入"——不然插入的块会落到表格外面 */
let cellEditing = false

function isTableCell(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLInputElement) && !(target instanceof HTMLTextAreaElement)) return false
  return Boolean(target.closest('.cm-table-shell'))
}

function emitCellEditing(next: boolean): void {
  if (cellEditing === next) return
  cellEditing = next
  emit('cell-editing', next)
}

function onFocusIn(event: FocusEvent): void {
  emitCellEditing(isTableCell(event.target))
}

function onFocusOut(event: FocusEvent): void {
  // 焦点在表格内部转移时 next 仍是输入框，只有真正离开才解除
  emitCellEditing(isTableCell(event.relatedTarget))
}

watch(() => props.modelValue, (value) => {
  if (!view || view.state.doc.toString() === value) return
  applyingExternal = true
  view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: value } })
  applyingExternal = false
})

function onUpdate(update: ViewUpdate): void {
  if (update.docChanged && !applyingExternal) {
    emit('update:modelValue', update.state.doc.toString())
    emit('change')
  }
  if (update.selectionSet && !applyingExternal) {
    moveCaretOutOfTable(update.view)
    if (!update.docChanged) openFootnoteCompletion(update.view)
  }
  if (update.docChanged || update.selectionSet) emitFormatState()
}

/**
 * 光标落到 `[^` 后面时主动唤起补全。
 *
 * <p>CodeMirror 默认只在输入时触发；列表被点掉之后再回来就看不到了。
 * 补全正在进行时不要重复调用，否则每次状态更新都会重启列表。
 */
function openFootnoteCompletion(editor: EditorView): void {
  if (!editor.state.selection.main.empty) return
  if (completionStatus(editor.state) === 'active') return
  const head = editor.state.selection.main.head
  const line = editor.state.doc.lineAt(head)
  if (!/\[\^[^\]\s]*$/.test(editor.state.sliceDoc(line.from, head))) return
  startCompletion(editor)
}

/**
 * 表格块永远是渲染态，光标落进去会被整块盖住（看不见也改不了），
 * 所以一落到表格行上就把它挪到表格之后。
 */
function moveCaretOutOfTable(editor: EditorView): void {
  const head = editor.state.selection.main.head
  const line = editor.state.doc.lineAt(head)
  if (!/^\s{0,3}\|/.test(line.text)) return
  const table = parseBlocks(editor.state.doc.toString()).find((block) =>
    block.kind === 'table'
    && head >= block.from
    && head <= block.to
    && isValidTable(editor.state.doc.sliceString(block.from, block.to)))
  if (!table) return
  const target = Math.min(table.to + 1, editor.state.doc.length)
  if (target !== head) editor.dispatch({ selection: { anchor: target } })
}

/* ---------------- 粘贴 / 拖入图片 ---------------- */

function imageFilesFrom(data: DataTransfer | null): File[] {
  if (!data) return []
  const files: File[] = []
  for (const item of Array.from(data.items)) {
    if (item.kind === 'file' && item.type.startsWith('image/')) {
      const file = item.getAsFile()
      if (file) files.push(file)
    }
  }
  return files
}

/** 事件发生在表格格子的输入框里时，交给浏览器默认处理，别走正文的插入逻辑 */
function isFormTarget(target: EventTarget | null): boolean {
  return target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement
}

function onPaste(event: ClipboardEvent, editor: EditorView): boolean {
  if (isFormTarget(event.target)) return false
  const files = imageFilesFrom(event.clipboardData)
  if (!files.length) return false
  event.preventDefault()
  void insertImages(editor, files)
  return true
}

function onDrop(event: DragEvent, editor: EditorView): boolean {
  if (isFormTarget(event.target)) return false
  const files = imageFilesFrom(event.dataTransfer)
  if (!files.length) return false
  event.preventDefault()
  void insertImages(editor, files)
  return true
}

async function insertImages(editor: EditorView, files: File[]): Promise<void> {
  for (const file of files) {
    try {
      const prepared = await shrinkIfNeeded(file)
      // 只有原图比正文宽时才写宽度，否则小图会被强行放大
      const width = (await imageWidth(prepared)) > 800 ? '|800' : ''

      // 内容已经存在就复用已有名字，不再重复上传
      const hash = await sha256(prepared)
      let name = hash ? imageStore.findByHash(hash)?.name ?? null : null
      if (!name) {
        const image = await imageStore.upload(prepared, pastedImageName(prepared))
        if (!image) {
          toast.error('图片上传失败')
          continue
        }
        name = image.name
      }

      const snippet = `![[${name}${width}]]`
      const { from, to } = editor.state.selection.main
      editor.dispatch({
        changes: { from, to, insert: snippet },
        selection: { anchor: from + snippet.length },
      })
    } catch {
      toast.error('图片上传失败')
    }
  }
}

/** 与后端一致的 SHA-256 十六进制串；非安全上下文下返回空串，退化成只靠后端判重 */
async function sha256(file: File): Promise<string> {
  try {
    const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer())
    return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
  } catch {
    return ''
  }
}

/** 与 Obsidian 一致的命名：Pasted image + 到秒的时间戳 */
function pastedImageName(file: File): string {
  const now = new Date()
  const pad = (value: number): string => String(value).padStart(2, '0')
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}`
    + `${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`
  const extension = file.type === 'image/jpeg' ? 'jpg' : file.type === 'image/webp' ? 'webp' : 'png'
  return `Pasted image ${stamp}.${extension}`
}

function imageWidth(file: File): Promise<number> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file)
    const image = new Image()
    image.onload = () => {
      URL.revokeObjectURL(url)
      resolve(image.naturalWidth)
    }
    image.onerror = () => {
      URL.revokeObjectURL(url)
      resolve(0)
    }
    image.src = url
  })
}

/** 后端单文件上限 1MB，超了先按面积等比缩到 1MB 以内再传 */
async function shrinkIfNeeded(file: File): Promise<File> {
  if (file.size <= 1024 * 1024) return file
  const bitmap = await createImageBitmap(file)
  const scale = Math.min(1, Math.sqrt((1024 * 1024) / file.size))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(bitmap.width * scale))
  canvas.height = Math.max(1, Math.round(bitmap.height * scale))
  const context = canvas.getContext('2d')
  if (!context) return file
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/webp', 0.9))
  if (!blob) return file
  return new File([blob], file.name.replace(/\.\w+$/, '') + '.webp', { type: 'image/webp' })
}

/* ---------------- 格式状态 ---------------- */

function emitFormatState(): void {
  if (!view) return
  emit('update:formatState', computeFormatState(view.state))
}

function parity(text: string, token: string): boolean {
  return (text.split(token).length - 1) % 2 === 1
}

/** 彩色高亮沿用 Obsidian 的约定：`==` 后面跟一个颜色圆点，渲染时按圆点取色 */
const HIGHLIGHT_EMOJI: Record<string, string> = {
  red: '🔴',
  orange: '🟠',
  yellow: '🟡',
  green: '🟢',
  blue: '🔵',
  purple: '🟣',
}

const EMOJI_COLOR: Record<string, string> = Object.fromEntries(
  Object.entries(HIGHLIGHT_EMOJI).map(([key, emoji]) => [emoji, key]),
)

const HIGHLIGHT_EMOJI_PATTERN = /^(🔴|🟠|🟡|🟢|🔵|🟣)/u

/** 点击源码里的颜色圆点时弹出的调色板 */
const HIGHLIGHT_MENU = [
  { key: '', label: '默认', hex: '' },
  { key: 'red', label: '红色', hex: '#ef4444' },
  { key: 'orange', label: '橙色', hex: '#f97316' },
  { key: 'yellow', label: '黄色', hex: '#eab308' },
  { key: 'green', label: '绿色', hex: '#22c55e' },
  { key: 'blue', label: '蓝色', hex: '#3b82f6' },
  { key: 'purple', label: '紫色', hex: '#8b5cf6' },
]

let highlightPalette: HTMLElement | null = null

function closeHighlightPalette(): void {
  if (!highlightPalette) return
  highlightPalette.remove()
  highlightPalette = null
  document.removeEventListener('mousedown', onPaletteOutside, true)
  document.removeEventListener('keydown', onPaletteKey, true)
}

function onPaletteOutside(event: Event): void {
  const target = event.target
  if (highlightPalette && target instanceof Node && highlightPalette.contains(target)) return
  closeHighlightPalette()
}

function onPaletteKey(event: Event): void {
  if (event instanceof KeyboardEvent && event.key === 'Escape') closeHighlightPalette()
}

/** 在点击位置弹出色板；选中颜色后替换整段高亮的颜色 */
function openHighlightPalette(x: number, y: number, pos: number): void {
  closeHighlightPalette()
  const box = document.createElement('div')
  box.className = 'cm-highlight-palette'
  box.style.left = `${x}px`
  box.style.top = `${y + 6}px`

  for (const item of HIGHLIGHT_MENU) {
    const button = document.createElement('button')
    button.type = 'button'
    const dot = document.createElement('span')
    dot.className = 'cm-highlight-dot'
    if (item.hex) dot.style.background = item.hex
    else dot.classList.add('cm-highlight-dot-default')
    const label = document.createElement('span')
    label.textContent = item.label
    button.append(dot, label)
    button.addEventListener('mousedown', (event) => {
      event.preventDefault()
      event.stopPropagation()
      if (!view) return
      view.dispatch({ selection: { anchor: pos } })
      applyHighlight(item.key)
      closeHighlightPalette()
    })
    box.appendChild(button)
  }

  document.body.appendChild(box)
  highlightPalette = box
  // 当前这次点击还没走完，等一轮再挂外部关闭
  window.setTimeout(() => {
    document.addEventListener('mousedown', onPaletteOutside, true)
    document.addEventListener('keydown', onPaletteKey, true)
  }, 0)
}

/** 点中 `==🔴` 里的圆点时，拦下光标定位，改为弹出色板 */
function onEditorMouseDown(event: MouseEvent): boolean {
  if (!view || event.button !== 0) return false
  const pos = view.posAtCoords({ x: event.clientX, y: event.clientY })
  if (pos === null) return false
  const line = view.state.doc.lineAt(pos)
  const offset = pos - line.from
  const emojis = new Set(Object.values(HIGHLIGHT_EMOJI))
  for (const index of [offset, offset - 2]) {
    if (index < 0 || index + 2 > line.text.length) continue
    if (!emojis.has(line.text.slice(index, index + 2))) continue
    if (!line.text.slice(0, index).endsWith('==')) continue
    event.preventDefault()
    openHighlightPalette(event.clientX, event.clientY, line.from + index)
    return true
  }
  return false
}

/** 光标处的高亮状态：transparent / default / red… */
function highlightKeyAt(before: string): string {
  const openIndex = before.lastIndexOf('==')
  if (openIndex < 0) return 'transparent'
  if ((before.slice(0, openIndex).split('==').length - 1) % 2 !== 0) return 'transparent'
  const content = before.slice(openIndex + 2)
  const emoji = content.match(HIGHLIGHT_EMOJI_PATTERN)?.[0]
  return emoji ? (EMOJI_COLOR[emoji] ?? 'default') : 'default'
}

/**
 * 应用或切换高亮。color 为空表示默认高亮 `==文字==`。
 *
 * <p>点在同一个颜色上是取消；换成别的颜色则替换标记，不会嵌套。
 */
function applyHighlight(color: string): void {
  if (!view) return
  const state = view.state
  const { from, to } = state.selection.main
  const doc = state.doc
  const line = doc.lineAt(from)
  const before = doc.sliceString(line.from, from)

  let start = from
  let end = to
  let content = doc.sliceString(from, to)
  let current = ''

  const openIndex = before.lastIndexOf('==')
  if (openIndex >= 0 && (before.slice(0, openIndex).split('==').length - 1) % 2 === 0) {
    const closeIndex = doc.sliceString(to).indexOf('==')
    if (closeIndex >= 0) {
      const absStart = line.from + openIndex
      const absEnd = to + closeIndex + 2
      const inner = doc.sliceString(absStart + 2, absEnd - 2)
      const emoji = inner.match(HIGHLIGHT_EMOJI_PATTERN)?.[0] ?? ''
      current = emoji ? (EMOJI_COLOR[emoji] ?? 'default') : 'default'
      start = absStart
      end = absEnd
      content = inner.slice(emoji.length)
    }
  }

  // 选区本身带着标记的情况：去掉标记再按新颜色包
  if (!current && content.startsWith('==') && content.endsWith('==') && content.length >= 4) {
    content = content.slice(2, -2)
    const emoji = content.match(HIGHLIGHT_EMOJI_PATTERN)?.[0] ?? ''
    current = emoji ? (EMOJI_COLOR[emoji] ?? 'default') : 'default'
    content = content.slice(emoji.length)
  }

  const requested = color || 'default'
  if (current && current === requested) {
    view.dispatch({
      changes: { from: start, to: end, insert: content },
      selection: { anchor: start, head: start + content.length },
    })
    view.focus()
    return
  }

  const open = color ? `==${HIGHLIGHT_EMOJI[color] ?? ''}` : '=='
  const text = `${open}${content}==`
  view.dispatch({
    changes: { from: start, to: end, insert: text },
    selection: { anchor: start + open.length, head: start + open.length + content.length },
  })
  view.focus()
}

function computeFormatState(state: EditorState): EditorFormatState {
  const { from, to } = state.selection.main
  const line = state.doc.lineAt(from)
  const before = state.doc.sliceString(line.from, from)
  const lineText = line.text
  const italicText = before.replace(/\*\*/g, '')
  const heading = lineText.match(/^\s{0,3}(#{1,6})\s+/)

  let block = 'p'
  if (heading) block = `h${Math.min(heading[1].length, 3)}`
  else if (/^\s{0,3}>/.test(lineText)) block = 'blockquote'
  else if (/^\s{0,3}```/.test(lineText)) block = 'pre'

  const highlight = highlightKeyAt(before)
  void to
  return {
    commands: {
      undo: undoDepth(state) > 0,
      redo: redoDepth(state) > 0,
      bold: parity(before, '**'),
      italic: parity(italicText, '*'),
      strikeThrough: parity(before, '~~'),
      inlineCode: parity(before, '`'),
      comment: parity(before, '%%'),
      insertUnorderedList: /^\s*[-*+]\s+/.test(lineText),
      insertOrderedList: /^\s*\d+[.)]\s+/.test(lineText),
      task: /^\s*[-*+]\s+\[[ xX]\]/.test(lineText),
    },
    block,
    highlight,
  }
}

/* ---------------- 文本操作 ---------------- */

function wrapInline(open: string, close = open): void {
  if (!view) return
  const { from, to } = view.state.selection.main
  const doc = view.state.doc
  if (from === to) {
    view.dispatch({ changes: { from, insert: open + close }, selection: { anchor: from + open.length } })
    return
  }

  const before = doc.sliceString(Math.max(0, from - open.length), from)
  const after = doc.sliceString(to, Math.min(doc.length, to + close.length))
  if (before === open && after === close) {
    view.dispatch({
      changes: [{ from: from - open.length, to: from }, { from: to, to: to + close.length }],
      selection: { anchor: from - open.length, head: to - open.length },
    })
    return
  }

  const selected = doc.sliceString(from, to)
  if (selected.length >= open.length + close.length
    && selected.startsWith(open) && selected.endsWith(close)) {
    const inner = selected.slice(open.length, selected.length - close.length)
    view.dispatch({ changes: { from, to, insert: inner }, selection: { anchor: from, head: from + inner.length } })
    return
  }

  view.dispatch({
    changes: { from, to, insert: open + selected + close },
    selection: { anchor: from + open.length, head: to + open.length },
  })
}

/** 对选区内每一行应用一次变换；返回 null 表示这行不变 */
function mapLines(view: EditorView, fn: (text: string) => string | null): void {
  const state = view.state
  const start = state.doc.lineAt(state.selection.main.from).number
  const end = state.doc.lineAt(state.selection.main.to).number
  const changes: { from: number; to: number; insert: string }[] = []
  for (let number = start; number <= end; number += 1) {
    const line = state.doc.line(number)
    const next = fn(line.text)
    if (next !== null && next !== line.text) changes.push({ from: line.from, to: line.to, insert: next })
  }
  if (changes.length) view.dispatch({ changes })
}

const RE_BULLET = /^(\s*)[-*+]\s+/
const RE_ORDERED = /^(\s*)\d+[.)]\s+/
const RE_TASK = /^(\s*)[-*+]\s+\[[ xX]\]\s*/
const RE_HEADING = /^\s{0,3}#{1,6}\s+/

function insertBlock(text: string): void {
  if (!view) return
  const state = view.state
  const { from, to } = state.selection.main
  const line = state.doc.lineAt(from)
  const prefix = line.from === from && !line.text.trim() ? '' : '\n\n'
  const suffix = line.to === to && !state.doc.sliceString(to, line.to).trim() ? '' : '\n\n'
  const snippet = prefix + text + suffix
  view.dispatch({ changes: { from, to, insert: snippet }, selection: { anchor: from + snippet.length } })
  view.focus()
}

function insertSnippet(open: string, close: string, placeholderText = ''): void {  if (!view) return
  const { from, to } = view.state.selection.main
  const selected = view.state.sliceDoc(from, to) || placeholderText
  const snippet = open + selected + close
  view.dispatch({
    changes: { from, to, insert: snippet },
    selection: { anchor: from + open.length, head: from + open.length + selected.length },
  })
  view.focus()
}

function runCommand(name: string, value?: string): void {
  if (!view) return
  switch (name) {
    case 'undo': undo(view); return
    case 'redo': redo(view); return
    case 'bold': wrapInline('**'); return
    case 'italic': wrapInline('*'); return
    case 'strikeThrough': wrapInline('~~'); return
    case 'highlight': applyHighlight(value ?? ''); return
    case 'comment': wrapInline('%%'); return
    case 'inlineCode': wrapInline('`'); return
    case 'insertUnorderedList':
      mapLines(view, (text) => {
        if (RE_TASK.test(text)) return text.replace(RE_TASK, '$1')
        if (RE_BULLET.test(text)) return text.replace(RE_BULLET, '$1')
        if (RE_ORDERED.test(text)) return text.replace(RE_ORDERED, '$1- ')
        return `- ${text}`
      })
      return
    case 'insertOrderedList':
      mapLines(view, (text) => {
        if (RE_TASK.test(text)) return text.replace(RE_TASK, '$1')
        if (RE_ORDERED.test(text)) return text.replace(RE_ORDERED, '$1')
        if (RE_BULLET.test(text)) return text.replace(RE_BULLET, '$11. ')
        return `1. ${text}`
      })
      return
    case 'task': toggleTask(); return
    case 'indent': shiftIndent(2); return
    case 'outdent': shiftIndent(-2); return
    default: return
  }
}

function toggleTask(): void {
  if (!view) return
  mapLines(view, (text) => {
    if (RE_TASK.test(text)) return text.replace(RE_TASK, '$1')
    if (RE_BULLET.test(text)) return text.replace(RE_BULLET, '$1- [ ] ')
    if (RE_ORDERED.test(text)) return text.replace(RE_ORDERED, '$1- [ ] ')
    return `- [ ] ${text}`
  })
}

function shiftIndent(delta: number): void {
  if (!view) return
  mapLines(view, (text) => {
    const current = text.match(/^\s*/)?.[0].length ?? 0
    const next = Math.max(0, current + delta)
    return ' '.repeat(next) + text.slice(current)
  })
}

function setBlock(tag: string): void {
  if (!view) return
  mapLines(view, (text) => {
    const stripped = text.replace(RE_HEADING, '')
    if (tag === 'p') return stripped
    if (tag === 'h1') return `# ${stripped}`
    if (tag === 'h2') return `## ${stripped}`
    if (tag === 'h3') return `### ${stripped}`
    if (tag === 'blockquote') return `> ${stripped}`
    if (tag === 'pre') return `\`\`\`\n${stripped}\n\`\`\``
    return stripped
  })
}

function insertTable(rows: number, cols: number): void {
  const safeRows = Math.max(2, rows)
  const safeCols = Math.max(1, cols)
  const header = `| ${Array.from({ length: safeCols }, (_, index) => `列 ${index + 1}`).join(' | ')} |`
  const separator = `| ${Array.from({ length: safeCols }, () => '---').join(' | ')} |`
  const body = Array.from({ length: safeRows - 2 }, () =>
    `| ${Array.from({ length: safeCols }, () => '   ').join(' | ')} |`,
  )
  insertBlock([header, separator, ...body].join('\n'))
}

function insertRule(): void {
  insertBlock('---')
}

function insertFence(): void {
  insertSnippet('```\n', '\n```', '')
}

/** 插入一个空的块级公式 */
function insertMath(): void {
  insertBlock('$$\n\n$$')
}

/** 插入脚注引用，并在文末追加定义、把光标移过去 */
function insertFootnote(): void {
  if (!view) return
  const id = nextFootnoteId(view.state.doc.toString())
  const { from, to } = view.state.selection.main
  insertNewFootnote(view, from, to, id)
}

function insertWikiLink(): void {
  insertSnippet('[[', ']]', '')
}

function insertLink(text: string, target: string): void {
  insertSnippet(`[${text}](`, ')', target)
}

/** 从图片面板插一条引用到光标处 */
function insertEmbed(name: string): void {
  if (!view) return
  const text = `![[${name}]]`
  const { from, to } = view.state.selection.main
  view.dispatch({
    changes: { from, to, insert: text },
    selection: { anchor: from + text.length },
  })
  view.focus()
}

function focus(): void {
  view?.focus()
}

function getSelectedText(): string | null {
  if (!view) return null
  const { from, to } = view.state.selection.main
  if (from === to) return null
  return view.state.sliceDoc(from, to).trim() || null
}

function scrollToTop(): void {
  if (view) view.scrollDOM.scrollTop = 0
}

defineExpose({
  focus,
  getSelectedText,
  runCommand,
  setBlock,
  insertTable,
  insertRule,
  insertMath,
  insertFootnote,
  insertFence,
  insertWikiLink,
  insertLink,
  insertEmbed,
  scrollToTop,
  scrollToAnchor,
})
</script>

<style>
.markdown-editor .cm-editor {
  min-height: 360px;
}

.markdown-editor .cm-content {
  padding-bottom: 200px;
  /* 内容宽度锁在可视区：否则宽表格会把整篇撑开，表格自己的横向滚动就失效了 */
  max-width: 100%;
}

/* 正文不需要横向滚动：长行由 lineWrapping 折行，代码块自己内部滚动 */
.markdown-editor .cm-scroller { overflow-x: hidden; }

/* 块内最后一个元素的底部外边距，会在块与块之间变成一条死空间 */
.markdown-editor .cm-md-block > :last-child { margin-bottom: 0; }

/* 整段只有一张图时，行内基线会在图片下方留一条缝。
   块级可去掉这条缝，但宽度要按图片收缩，否则工具栏和缩放手柄会跑到整行最右边 */
.markdown-editor .cm-md-block p > .cm-image:only-child { display: block; width: fit-content; }

.markdown-editor .cm-md-block {
  padding: 2px 0;
}

.markdown-editor .cm-md-fence-shell {
  position: relative;
  margin: 10px 0;
}

.markdown-editor .cm-md-fence {
  margin: 0;
  border-radius: 10px;
  background: #f7f7f6;
  padding: 30px 14px 12px;
  overflow-x: auto;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 13px;
  line-height: 1.7;
}

.markdown-editor .cm-fence-bar {
  position: absolute;
  z-index: 1;
  top: 7px;
  right: 10px;
  display: flex;
  align-items: center;
  gap: 8px;
}

.markdown-editor .cm-fence-lang {
  color: #a1a1a6;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 11.5px;
  letter-spacing: .02em;
  user-select: none;
}

.markdown-editor .cm-fence-copy {
  display: inline-flex;
  height: 22px;
  width: 22px;
  align-items: center;
  justify-content: center;
  border-radius: 5px;
  color: #a1a1a6;
  transition: background-color .15s ease, color .15s ease;
}

.markdown-editor .cm-fence-copy:hover {
  background: #e8e8e6;
  color: #3f3f46;
}

.markdown-editor .cm-fence-copy-done {
  color: #2f8c6b;
}

.markdown-editor .cm-md-fence code {
  font-family: inherit;
  background: transparent;
  padding: 0;
}

/* 编辑围栏时的代码区：三行源码也要看得出是个代码块 */
.markdown-editor .cm-fence-line {
  background: #f7f7f6;
  padding-left: 14px;
  padding-right: 14px;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 13px;
  line-height: 1.7;
}

.markdown-editor .cm-fence-line-start {
  border-top-left-radius: 10px;
  border-top-right-radius: 10px;
  padding-top: 9px;
}

.markdown-editor .cm-fence-line-end {
  border-bottom-left-radius: 10px;
  border-bottom-right-radius: 10px;
  padding-bottom: 9px;
}

.markdown-editor .cm-md-math {
  overflow-x: auto;
  border: 2px solid transparent;
  border-radius: 10px;
  padding: 8px 0;
  transition: border-color .12s ease, background-color .12s ease;
}

/* 公式块没有可见边界，悬停时给一圈描边，提示这是一整块可以点进去编辑 */
.markdown-editor .cm-md-math:hover {
  border-color: #b9e3d0;
  background: #fbfdfc;
}

.markdown-editor .tag-chip {
  display: inline-block;
  border-radius: 5px;
  background: #eef6f1;
  padding: 0 5px;
  color: #2f8c6b;
  font-size: .92em;
  line-height: 1.6;
  cursor: pointer;
}

.markdown-editor .tag-chip:hover {
  background: #dcefe4;
}

.markdown-editor .footnote-ref {
  font-size: .75em;
  line-height: 0;
  vertical-align: super;
}

.markdown-editor .footnote-ref a {
  color: #2f8c6b;
  text-decoration: none;
  padding: 0 2px;
}

.markdown-editor .cm-footnote-def {
  display: flex;
  gap: 6px;
  border-left: 2px solid #e4e4e7;
  margin: 4px 0;
  padding: 2px 0 2px 10px;
  color: #71717a;
  font-size: 13px;
  line-height: 1.7;
}

.markdown-editor .cm-footnote-label {
  flex-shrink: 0;
  color: #2f8c6b;
}

/* 从引用跳过来时闪两下，让用户确认对应的是哪条说明 */
.markdown-editor .cm-footnote-def.cm-footnote-flash {
  animation: footnote-flash 1.6s ease-out;
}

@keyframes footnote-flash {
  0%, 22%, 44% { background-color: #fde68a; }
  11%, 33%, 100% { background-color: transparent; }
}

/* 跳转到标题/块之后，命中的那一行闪两下 */
.markdown-editor .cm-flash-line {
  animation: line-flash 1.7s ease-out;
}

@keyframes line-flash {
  0%, 22%, 44% { background-color: #fde68a; }
  11%, 33%, 100% { background-color: transparent; }
}

.markdown-editor .cm-md-block .ta-center { text-align: center; }
.markdown-editor .cm-md-block .ta-right { text-align: right; }

.markdown-editor .cm-md-block img {
  max-width: 100%;
  border-radius: 8px;
}

/* 高亮：默认黄色，带颜色圆点的按圆点取色 */
.markdown-editor .cm-md-block mark {
  border-radius: 3px;
  background: #fff3b0;
  padding: 0 2px;
}
.markdown-editor .cm-md-block .hl-red { background: #fecaca; }
.markdown-editor .cm-md-block .hl-orange { background: #fed7aa; }
.markdown-editor .cm-md-block .hl-yellow { background: #fef08a; }
.markdown-editor .cm-md-block .hl-green { background: #bbf7d0; }
.markdown-editor .cm-md-block .hl-blue { background: #bfdbfe; }
.markdown-editor .cm-md-block .hl-purple { background: #e9d5ff; }

/* 点击源码里的颜色圆点弹出的调色板 */
.cm-highlight-palette {
  position: fixed;
  z-index: 950;
  width: 150px;
  border: 1px solid #ececec;
  border-radius: 12px;
  background: #ffffff;
  padding: 6px;
  box-shadow: 0 10px 28px rgba(24, 24, 27, .16);
}
.cm-highlight-palette button {
  display: flex;
  width: 100%;
  align-items: center;
  gap: 9px;
  border-radius: 6px;
  padding: 6px 9px;
  color: #27272a;
  font-size: 13px;
}
.cm-highlight-palette button:hover { background: #e8f5ee; color: #247456; }
.cm-highlight-dot {
  height: 13px;
  width: 13px;
  flex-shrink: 0;
  border-radius: 50%;
  box-shadow: inset 0 0 0 1px rgba(0, 0, 0, .08);
}
.cm-highlight-dot-default { background: linear-gradient(135deg, #f4f4f5 50%, #d4d4d8 50%); }

/* 编辑态里注释保留为灰色文本，只有阅读模式才隐藏 */
.markdown-editor .md-comment {
  color: #a1a1aa;
  white-space: pre-wrap;
}

.markdown-editor .cm-md-block .image-missing {
  display: block;
  margin: 10px 0;
  border-radius: 10px;
  background: #f7f7f6;
  padding: 22px;
  color: #9a9a9e;
  font-size: 13px;
  text-align: center;
}

.markdown-editor .math-inline .katex {
  font-size: 1.02em;
}

/* 渲染块的内容样式：Tailwind preflight 会重置 list-style，这里显式补回来 */
.markdown-editor .cm-md-block h1,
.markdown-editor .cm-md-block h2,
.markdown-editor .cm-md-block h3 {
  margin: 26px 0 12px;
  color: #1f2933;
  font-weight: 700;
  line-height: 1.35;
}

.markdown-editor .cm-md-block h1 { font-size: 28px; }
.markdown-editor .cm-md-block h2 { font-size: 22px; }
.markdown-editor .cm-md-block h3 { font-size: 18px; }
.markdown-editor .cm-md-block p { margin: 0 0 15px; }
.markdown-editor .cm-md-block ul,
.markdown-editor .cm-md-block ol { margin: 0 0 17px 24px; }
.markdown-editor .cm-md-block ul { list-style: disc outside; }
.markdown-editor .cm-md-block ol { list-style: decimal outside; }
.markdown-editor .cm-md-block li { display: list-item; padding-left: 4px; }
.markdown-editor .cm-md-block .task-list { margin-left: 2px; padding-left: 0; list-style: none; }
.markdown-editor .cm-md-block .task-list li { padding-left: 0; }
.markdown-editor .cm-md-block .task-box {
  position: relative;
  display: inline-flex;
  width: 16px;
  height: 16px;
  margin-right: 8px;
  border: 1.5px solid #d4d4d8;
  border-radius: 4px;
  background: #ffffff;
  cursor: pointer;
  vertical-align: -3px;
  transition: background-color .12s ease, border-color .12s ease;
}
.markdown-editor .cm-md-block .task-box:hover { border-color: #a1a1aa; }
.markdown-editor .cm-md-block .task-box[data-checked="true"] {
  border-color: #2f8c6b;
  background: #2f8c6b;
}
.markdown-editor .cm-md-block .task-box[data-checked="true"]::after {
  position: absolute;
  top: 50%;
  left: 50%;
  width: 9px;
  height: 5px;
  border-left: 2px solid #ffffff;
  border-bottom: 2px solid #ffffff;
  content: '';
  transform: translate(-50%, -55%) rotate(-45deg);
}
.markdown-editor .cm-md-block .task-list li:has(.task-box[data-checked="true"]) {
  color: #a1a1aa;
  text-decoration: line-through;
}
.markdown-editor .cm-md-block blockquote {
  margin: 18px 0;
  border-left: 3px solid #8fc9b0;
  padding-left: 14px;
  color: #6b7280;
}
.markdown-editor .cm-md-block hr {
  height: 0;
  margin: 22px 0;
  border: 0;
  border-top: 2px solid #dcdcdc;
}
.markdown-editor .cm-md-block a { color: #2f8c6b; text-decoration: underline; cursor: pointer; }
.markdown-editor .cm-md-block code {
  border-radius: 4px;
  background: #f1f1ef;
  padding: 2px 5px;
  font-family: Consolas, monospace;
  font-size: 13px;
}
.markdown-editor .cm-md-block .wikilink-chip { color: #2f8c6b; text-decoration: underline; cursor: pointer; }
.markdown-editor .cm-md-block table {
  display: block;
  max-width: 100%;
  overflow-x: auto;
  margin: 16px 0;
  border-collapse: collapse;
}
.markdown-editor .cm-md-block th,
.markdown-editor .cm-md-block td {
  min-width: 120px;
  height: 40px;
  border: 1px solid #e4e4e7;
  padding: 7px 10px;
  text-align: left;
  vertical-align: top;
}
.markdown-editor .cm-md-block th { background: #f7f7f5; font-weight: 600; }

/* 表格格子：不编辑时显示渲染结果（粗体、行内码、双链），点一下才露出输入框。
   列宽固定、高度随内容变：文字超出宽度就折行，每折一行多一行高度 */
.markdown-editor .cm-md-block .cm-md-table th,
.markdown-editor .cm-md-block .cm-md-table td { position: relative; }
.markdown-editor .cm-md-block .cm-md-table .cm-table-cell-view {
  display: block;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  word-break: break-word;
}
/* 输入框绝对定位铺满格子：不参与列宽计算，编辑时格子尺寸不会跳 */
.markdown-editor .cm-md-block .cm-md-table .cm-table-input {
  position: absolute;
  inset: 0;
  display: none;
  width: 100%;
  height: 100%;
  border: 0;
  background: transparent;
  padding: 7px 10px;
  font: inherit;
  line-height: inherit;
  color: inherit;
  outline: none;
  overflow: hidden;
  resize: none;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.markdown-editor .cm-md-block .cm-md-table .cm-cell-editing .cm-table-cell-view { visibility: hidden; }
.markdown-editor .cm-md-block .cm-md-table .cm-cell-editing .cm-table-input { display: block; }

/* 表格外壳：上方/左方留出拖拽手柄的位置，右侧留出放列加号的位置；
   宽度跟着表格走，加号才落在表格中间而不是整行中间 */
.cm-table-shell {
  position: relative;
  width: fit-content;
  max-width: 100%;
  margin: 16px 0;
  padding: 18px 26px 0 18px;
}

/* 横向滚动交给这一层：表格下方才能夹出一条放加号的窄带 */
.cm-table-body { max-width: 100%; overflow-x: auto; }
.markdown-editor .cm-md-block .cm-md-table {
  display: table;
  /* 固定列宽：文字多了折行而不是把列撑宽 */
  table-layout: fixed;
  width: 100%;
  min-width: 100%;
  max-width: none;
  margin: 0;
  overflow: visible;
}

/* 下方窄带是 tfoot 里的整行，宽度天然等于整张表；右侧窄带贴在表格右边外侧 */
.markdown-editor .cm-md-block td.cm-table-row-strip {
  height: 26px;
  min-width: 0;
  border: 0;
  border-top: 1px solid #ededed;
  padding: 0;
  cursor: pointer;
  text-align: center;
  vertical-align: middle;
}
.markdown-editor .cm-md-block td.cm-table-row-strip:hover { background: #f7f7f5; }
.cm-table-col-strip {
  position: absolute;
  top: 0;
  right: 0;
  display: none;
  width: 26px;
  align-items: center;
  justify-content: center;
  cursor: pointer;
}
.cm-table-col-strip:hover { background: #f7f7f5; }

.cm-table-add {
  display: none;
  height: 22px;
  width: 22px;
  align-items: center;
  justify-content: center;
  border: 0;
  background: transparent;
  color: #9a9a9e;
  cursor: pointer;
  font-size: 18px;
  line-height: 1;
}
.cm-table-add:hover { color: #247456; }

/* 行列拖拽手柄：只在这两条留白里出现，鼠标进留白才显示 */
.cm-table-gutter { position: absolute; z-index: 3; }
.cm-table-gutter-row { left: 0; width: 18px; }
.cm-table-gutter-col { top: 0; height: 18px; }
.cm-table-grip {
  position: absolute;
  display: none;
  align-items: center;
  justify-content: center;
  border: 0;
  background: transparent;
  padding: 0;
  color: #b4b4b8;
  cursor: grab;
}
.cm-table-grip:hover { color: #247456; }
.cm-table-grip:active { cursor: grabbing; }
.cm-table-grip-row { left: 0; width: 18px; }
.cm-table-grip-col { top: 0; height: 18px; }

/* 拖动时显示的插入位置指示线 */
.cm-table-drop-line {
  position: absolute;
  z-index: 4;
  display: none;
  border-radius: 1px;
  background: #247456;
  pointer-events: none;
}

/* 单元格选区与操作条 */
.markdown-editor .cm-md-block .cm-md-table th.cm-cell-selected,
.markdown-editor .cm-md-block .cm-md-table td.cm-cell-selected { background: #e8f5ee; }
.cm-table-tools {
  position: absolute;
  z-index: 3;
  display: none;
  gap: 4px;
  border-radius: 8px;
  background: #ffffff;
  padding: 4px;
  box-shadow: 0 6px 18px rgba(24, 24, 27, .16);
}
.cm-table-tools button { border-radius: 5px; padding: 4px 8px; font-size: 12px; color: #3f3f46; }
.cm-table-tools button:hover { background: #e8f5ee; color: #247456; }
.markdown-editor .cm-md-block mark { border-radius: 3px; background: #fff3b0; padding: 0 2px; }

/* 图片交互：选中描边 + 右下角改宽手柄。
   这组样式不限定在 .markdown-editor 下，阅读视图复用了同一套 DOM */
.cm-image { position: relative; display: inline-block; max-width: 100%; }
.cm-image img { display: block; max-width: 100%; border-radius: 8px; }
.cm-image-selected img { box-shadow: 0 0 0 3px #3f3f46; }
.cm-image-resize {
  position: absolute;
  right: 6px;
  bottom: 6px;
  display: none;
  height: 18px;
  width: 18px;
  align-items: center;
  justify-content: center;
  border-radius: 4px;
  background: rgba(255, 255, 255, .9);
  color: #3f3f46;
  cursor: nwse-resize;
  box-shadow: 0 1px 4px rgba(24, 24, 27, .18);
}
.cm-image-selected .cm-image-resize { display: inline-flex; }
.cm-image-resizing { user-select: none; }
.cm-image-lightbox {
  position: fixed;
  z-index: 900;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(0, 0, 0, .82);
  padding: 32px;
  cursor: zoom-out;
}
.cm-image-lightbox img { max-width: 100%; max-height: 100%; border-radius: 6px; box-shadow: 0 24px 60px rgba(0, 0, 0, .5); }

/* 自动补全：默认是系统蓝底单行，和站内浮层不搭 */
.markdown-editor .cm-tooltip.cm-tooltip-autocomplete {
  overflow: hidden;
  border: 1px solid #e4e4e7;
  border-radius: 10px;
  background: #ffffff;
  box-shadow: 0 10px 28px rgba(24, 24, 27, .14);
}
.markdown-editor .cm-tooltip-autocomplete > ul {
  max-height: 260px;
  padding: 4px;
  font-family: inherit;
  font-size: 13px;
}
.markdown-editor .cm-tooltip-autocomplete > ul > li {
  display: flex;
  align-items: baseline;
  gap: 10px;
  border-radius: 6px;
  padding: 6px 9px;
  color: #3f3f46;
  line-height: 1.5;
}
.markdown-editor .cm-tooltip-autocomplete > ul > li[aria-selected] {
  background: #e8f5ee;
  color: #1f6f52;
}
.markdown-editor .cm-tooltip-autocomplete .cm-completionLabel {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 12.5px;
}
.markdown-editor .cm-tooltip-autocomplete .cm-completionDetail {
  margin-left: auto;
  overflow: hidden;
  color: #a1a1aa;
  font-style: normal;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.markdown-editor .cm-tooltip-autocomplete > ul > li[aria-selected] .cm-completionDetail {
  color: #5c9c80;
}
</style>
