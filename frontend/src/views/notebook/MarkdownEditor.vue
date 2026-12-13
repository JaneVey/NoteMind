<template>
  <div ref="hostRef" class="markdown-editor" />
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { EditorState } from '@codemirror/state'
import { autocompletion, type CompletionContext, type CompletionResult } from '@codemirror/autocomplete'
import {
  EditorView,
  drawSelection,
  dropCursor,
  keymap,
  placeholder,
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
import { openSearchPanel, search, searchKeymap } from '@codemirror/search'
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
}>()

const emit = defineEmits<{
  'update:modelValue': [string]
  change: []
  'update:formatState': [state: EditorFormatState]
  'open-note-link': [target: string]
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
  '.cm-searchMatch': { backgroundColor: '#fff3b0', outline: '1px solid #f0d264' },
  '.cm-searchMatch-selected': { backgroundColor: '#ffd54f' },
  '.cm-panels': { backgroundColor: '#fafafa' },
  '.cm-panels.cm-panels-top': { borderBottom: '1px solid #e4e4e7', borderTop: 'none' },
  '.cm-textfield': { border: '1px solid #e4e4e7', borderRadius: '6px', padding: '4px 8px', fontSize: '13px' },
  '.cm-button': {
    border: '1px solid #e4e4e7',
    borderRadius: '6px',
    backgroundColor: '#ffffff',
    backgroundImage: 'none',
    padding: '4px 10px',
    fontSize: '13px',
    color: '#3f3f46',
  },
}, { dark: false })

/** `[[` 补笔记、`![[` 补图片；选中即补上收尾的 `]]` */
function wikiCompletion(context: CompletionContext): CompletionResult | null {
  // 先判 `![[`：它也满足 `[[` 的模式，顺序反了会把 `!` 留在原地
  const embed = context.matchBefore(/!\[\[[^\[\]\n]*/)
  if (embed) {
    const options = imageStore.images.map((image) => ({
      label: image.name,
      detail: '图片',
      apply: `${image.name}]]`,
    }))
    return { from: embed.from + 3, options, filter: true }
  }

  const before = context.matchBefore(/\[\[[^\]\n]*/)
  if (!before) return null
  const options = (props.linkCandidates ?? []).map((candidate) => ({
    label: candidate.title,
    detail: candidate.path || undefined,
    apply: `${candidate.title}]]`,
  }))
  return { from: before.from + 2, options, filter: true }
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
      fenceLineDecorations,
      search({ top: true }),
      keymap.of([...defaultKeymap, ...historyKeymap, ...searchKeymap, indentWithTab]),
      placeholder('开始记录你的想法...'),
      editorTheme,
      EditorView.updateListener.of(onUpdate),
      EditorView.domEventHandlers({
        paste: onPaste,
        drop: onDrop,
      }),
    ],
  })
  view = new EditorView({ state, parent: hostRef.value as HTMLElement })
  hostRef.value?.addEventListener('nm:open-link', onOpenLink)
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
  hostRef.value?.removeEventListener('nm:open-link', onOpenLink)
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
  if (update.selectionSet && !applyingExternal) moveCaretOutOfTable(update.view)
  if (update.docChanged || update.selectionSet) emitFormatState()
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

function computeFormatState(state: EditorState): EditorFormatState {
  const { from, to } = state.selection.main
  const line = state.doc.lineAt(from)
  const before = state.doc.sliceString(line.from, from)
  const lineText = line.text
  const italicText = before.replace(/\*\*/g, '')
  const heading = lineText.match(/^\s{0,3}(#{1,6})\s+/)
  const colorMatch = [...before.matchAll(/<span class="pc-([0-9a-f]{6})">/g)].pop()

  let block = 'p'
  if (heading) block = `h${Math.min(heading[1].length, 3)}`
  else if (/^\s{0,3}>/.test(lineText)) block = 'blockquote'
  else if (/^\s{0,3}```/.test(lineText)) block = 'pre'

  const highlight = parity(before, '==')
  void to
  return {
    commands: {
      undo: undoDepth(state) > 0,
      redo: redoDepth(state) > 0,
      bold: parity(before, '**'),
      italic: parity(italicText, '*'),
      underline: before.split('<u>').length > before.split('</u>').length,
      strikeThrough: parity(before, '~~'),
      insertUnorderedList: /^\s*[-*+]\s+/.test(lineText),
      insertOrderedList: /^\s*\d+[.)]\s+/.test(lineText),
      task: /^\s*[-*+]\s+\[[ xX]\]/.test(lineText),
    },
    block,
    color: colorMatch ? `#${colorMatch[1]}` : '#3f3f46',
    highlight: highlight ? '#fff9c4' : 'transparent',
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
    case 'underline': wrapInline('<u>', '</u>'); return
    case 'strikeThrough': wrapInline('~~'); return
    case 'highlight': wrapInline('=='); return
    case 'highlightColor':
      wrapInline(`<span class="hc-${(value ?? '#fff3b0').replace('#', '').toLowerCase()}">`, '</span>')
      return
    case 'inlineCode': wrapInline('`'); return
    case 'color': wrapInline(`<span class="pc-${(value ?? '#ff0000').replace('#', '').toLowerCase()}">`, '</span>'); return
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

/**
 * 去掉包住光标的最近一层 `<span class="pc-/hc-">`。
 *
 * <p>只在当前行里找：跨行包一层颜色没有意义，也会让删除范围扑空。
 */
function clearInlineSpan(prefix: 'pc' | 'hc'): void {
  if (!view) return
  const state = view.state
  const cursor = state.selection.main.from
  const line = state.doc.lineAt(cursor)
  const offset = cursor - line.from
  const openPattern = new RegExp(`<span class="${prefix}-[0-9a-f]{6}">`, 'gi')
  let open: RegExpExecArray | null = null
  let match = openPattern.exec(line.text)
  while (match) {
    if (match.index >= offset) break
    open = match
    match = openPattern.exec(line.text)
  }
  if (!open) return
  const closeIndex = line.text.indexOf('</span>', open.index)
  if (closeIndex < 0) return
  view.dispatch({
    changes: [
      { from: line.from + open.index, to: line.from + open.index + open[0].length },
      { from: line.from + closeIndex, to: line.from + closeIndex + 7 },
    ],
  })
}

function clearHighlight(): void {
  clearInlineSpan('hc')
}

function clearColor(): void {
  clearInlineSpan('pc')
}

/** 橡皮擦：抹掉选区里的全部行内标记，留下纯文本 */
function clearFormat(): void {
  if (!view) return
  const { from, to } = view.state.selection.main
  if (from === to) return
  const cleaned = view.state.sliceDoc(from, to)
    .replace(/\*\*(.*?)\*\*/g, '$1')
    .replace(/__(.*?)__/g, '$1')
    .replace(/~~(.*?)~~/g, '$1')
    .replace(/==(.*?)==/g, '$1')
    .replace(/\*(.*?)\*/g, '$1')
    .replace(/`(.*?)`/g, '$1')
    .replace(/<\/?u>/g, '')
    .replace(/<\/?mark>/g, '')
    .replace(/<span class="(?:pc|hc)-[0-9a-f]{6}">/g, '')
    .replace(/<\/span>/g, '')
  view.dispatch({
    changes: { from, to, insert: cleaned },
    selection: { anchor: from, head: from + cleaned.length },
  })
}

function setBlock(tag: string): void {
  if (!view) return
  mapLines(view, (text) => {
    const stripped = text.replace(RE_HEADING, '')
    if (tag === 'p' || tag === 'div') return stripped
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

function openSearch(): void {
  if (view) openSearchPanel(view)
}

function scrollToTop(): void {
  if (view) view.scrollDOM.scrollTop = 0
}

defineExpose({
  focus,
  getSelectedText,
  runCommand,
  setBlock,
  clearFormat,
  clearHighlight,
  clearColor,
  insertTable,
  insertRule,
  insertFence,
  insertWikiLink,
  insertLink,
  insertEmbed,
  openSearch,
  scrollToTop,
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
  padding: 8px 0;
}

.markdown-editor .cm-md-block img {
  max-width: 100%;
  border-radius: 8px;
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

/* 默认搜索面板用 <br> 换行，窄栏里会折成锯齿状；改成按行流式排布 */
.markdown-editor .cm-panel.cm-search {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  padding: 9px 12px;
  font-size: 13px;
}

.markdown-editor .cm-panel.cm-search br { display: none; }
.markdown-editor .cm-panel.cm-search .cm-textfield { flex: 1 1 120px; min-width: 0; }
.markdown-editor .cm-panel.cm-search label {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 12px;
  color: #71717a;
}
.markdown-editor .cm-panel.cm-search button[name="close"] {
  border: 0;
  background: transparent;
  color: #a1a1aa;
  font-size: 16px;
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
</style>
