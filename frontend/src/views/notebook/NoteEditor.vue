<template>
  <main class="flex min-h-0 min-w-0 flex-1 flex-col overflow-clip bg-white">
    <EditorToolbar
      :view-mode="viewMode"
      :format-state="formatState"
      :insert-disabled="cellEditing"
      @run-command="runCommand"
      @format-block="setBlock"
      @select-block="setBlock"
      @insert-table="insertTable"
      @export-markdown="exportMarkdown"
      @insert-wiki-link="insertWikiLink"
      @insert-markdown-link="openLinkDialog"
      @insert-todo="insertTodo"
      @insert-horizontal-rule="insertRule"
      @insert-math="insertMath"
      @insert-footnote="insertFootnote"
      @toggle-mode="toggleViewMode"
    />

    <LinkDialog
      v-if="linkDialog"
      :text="linkDialog.text"
      :target="linkDialog.target"
      @close="linkDialog = null"
      @confirm="confirmMarkdownLink"
    />

    <article ref="articleRef" class="min-h-0 flex-1 overflow-y-auto overflow-x-hidden bg-white">
      <div class="editor-page">
        <input
          :value="titleDraft"
          class="title-input"
          placeholder="无标题笔记"
          @compositionstart="composing = true"
          @compositionend="onCompositionEnd"
          @input="onTitleDraftInput"
          @blur="commitTitle"
          @keydown.enter.prevent="commitTitle"
        />

        <MarkdownEditor
          v-if="viewMode === 'writing'"
          :key="noteId"
          ref="editorRef"
          class="editor-body"
          :model-value="content"
          :link-candidates="linkCandidates"
          :note-title="title"
          @update:model-value="onEditorInput"
          @change="emit('change')"
          @update:format-state="formatState = $event"
          @cell-editing="cellEditing = $event"
          @open-note-link="emit('open-note-link', $event)"
          @search-tag="emit('search-tag', $event)"
        />

        <textarea
          v-else-if="viewMode === 'source'"
          :key="`source-${noteId}`"
          :value="content"
          class="source-editor"
          spellcheck="false"
          @compositionstart="composing = true"
          @compositionend="onCompositionEnd"
          @input="onSourceInput"
        />

        <section
          v-else
          ref="readingRef"
          class="reading-content"
          v-html="renderedNoteContent"
          @click="onReadingClick"
          @error.capture="onReadingImageError"
        />
      </div>
    </article>
  </main>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import type { Id } from '@/types/common'
import { useImageStore } from '@/stores/imageStore'
import { renderMarkdown } from '@/utils/markdown'
import { applyPaletteClasses, renderMathIn } from '@/utils/richDom'
import { decorateImages } from './imageWidgets'
import EditorToolbar from './EditorToolbar.vue'
import LinkDialog from './LinkDialog.vue'
import MarkdownEditor from './MarkdownEditor.vue'
import type { EditorFormatState, LinkCandidate, ViewMode } from './types'

/**
 * 编辑器主区：工具栏 + 标题输入 + 正文（实时编辑 / 源码 / 阅读三种视图）。
 *
 * <p>正文唯一的事实来源是 `content` 这段 Markdown 字符串。实时编辑与源码模式
 * 都直接编辑它，阅读模式只是渲染结果，中间没有 HTML 往返。
 *
 * <p>标题用 `commit-title` 在失焦或回车时提交，正文变化通过 `update:content` 上抛，
 * 容器负责未保存标记与防抖保存。
 */
const props = defineProps<{
  noteId: Id
  title: string
  content: string
  viewMode: ViewMode
  /** 双链候选，含标题与所在文件夹路径 */
  linkCandidates: LinkCandidate[]
}>()

const emit = defineEmits<{
  'commit-title': [title: string]
  'title-invalid': [message: string]
  'update:content': [content: string]
  'update:viewMode': [mode: ViewMode]
  change: []
  /** 点击正文里的内部链接：交给页面容器决定打开还是新建 */
  'open-note-link': [target: string]
  /** 点击 #标签：交给页面容器打开搜索面板 */
  'search-tag': [tag: string]
}>()

const editorRef = ref<InstanceType<typeof MarkdownEditor> | null>(null)
const articleRef = ref<HTMLElement | null>(null)
const readingRef = ref<HTMLElement | null>(null)
const linkDialog = ref<{ text: string; target: string } | null>(null)
/** 输入法组字中：组字过程不写回模型 */
const composing = ref(false)
const titleDraft = ref(props.title)
const formatState = ref<EditorFormatState>({
  commands: {},
  block: 'p',
  highlight: 'transparent',
})
/** 光标在表格格子里时禁用工具栏的「插入」，避免块级内容插到表格外面 */
const cellEditing = ref(false)

const imageStore = useImageStore()
const renderedNoteContent = computed(() => {
  // 读一下清单版本，图片上传/改名/删除后这里会重算
  imageStore.version
  return renderMarkdown(props.content)
})

onMounted(() => {
  void imageStore.ensureLoaded()
})

watch(() => props.title, (value) => {
  titleDraft.value = value
})

/** 阅读视图的公式与调色板类需要在 v-html 落地之后再处理 */
watch([renderedNoteContent, () => props.viewMode], () => {
  nextTick(() => {
    if (!readingRef.value) return
    applyPaletteClasses(readingRef.value)
    renderMathIn(readingRef.value)
    // 阅读视图只有「查看大图」，没有编辑与改宽
    decorateImages(readingRef.value)
  })
})

function onTitleDraftInput(event: Event): void {
  if (composing.value) return
  const target = event.target
  if (!(target instanceof HTMLInputElement)) return
  titleDraft.value = target.value
}

/** 空标题与含 `/` 的标题在本地就拦下，避免白发一次请求 */
function commitTitle(): void {
  if (composing.value) return
  const value = titleDraft.value.trim()
  if (!value) {
    titleDraft.value = props.title
    return
  }
  if (value.includes('/')) {
    titleDraft.value = props.title
    emit('title-invalid', '标题不能包含 /')
    return
  }
  if (value === props.title) {
    titleDraft.value = props.title
    return
  }
  emit('commit-title', value)
}

function onEditorInput(value: string): void {
  emit('update:content', value)
}

function onSourceInput(event: Event): void {
  if (composing.value) return
  const target = event.target
  if (!(target instanceof HTMLTextAreaElement)) return
  emit('update:content', target.value)
  emit('change')
}

function onCompositionEnd(event: CompositionEvent): void {
  composing.value = false
  if (event.target instanceof HTMLTextAreaElement) onSourceInput(event)
}

function toggleViewMode(): void {
  emit('update:viewMode', props.viewMode === 'reading' ? 'writing' : 'reading')
}

/* ---------------- 工具栏转发 ---------------- */

function runCommand(command: string, value?: string): void {
  editorRef.value?.runCommand(command, value)
}

function setBlock(tag: string): void {
  editorRef.value?.setBlock(tag)
}

function insertTable(payload: { rows: number; cols: number }): void {
  editorRef.value?.insertTable(payload.rows, payload.cols)
}

function insertTodo(): void {
  editorRef.value?.runCommand('task')
}

function insertRule(): void {
  editorRef.value?.insertRule()
}

function insertMath(): void {
  editorRef.value?.insertMath()
}

function insertFootnote(): void {
  editorRef.value?.insertFootnote()
}

function insertWikiLink(): void {
  editorRef.value?.insertWikiLink()
}

function openLinkDialog(): void {
  linkDialog.value = { text: editorRef.value?.getSelectedText() ?? '', target: '' }
}

function confirmMarkdownLink(text: string, target: string): void {
  linkDialog.value = null
  editorRef.value?.insertLink(text, target)
}

function exportMarkdown(): void {
  const blob = new Blob([props.content], { type: 'text/markdown;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = `${props.title || '未命名笔记'}.md`
  anchor.click()
  URL.revokeObjectURL(url)
}

function getSelectedText(): string | null {
  return editorRef.value?.getSelectedText() ?? null
}

/** 从图片面板插入一条引用；阅读态先切回编辑态 */
async function insertImageEmbed(name: string): Promise<void> {
  if (props.viewMode !== 'writing') {
    emit('update:viewMode', 'writing')
    await nextTick()
  }
  editorRef.value?.insertEmbed(name)
}

/* ---------------- 阅读视图里的交互 ---------------- */

/**
 * 阅读视图是 v-html 出来的静态结构，链接和勾选框得自己接线。
 *
 * <p>待办按「第几个勾选框」对回源码里的第几条 `- [ ]`：
 * 渲染顺序与文档顺序一致，所以下标能对上。
 */
function onReadingClick(event: MouseEvent): void {
  const target = event.target as HTMLElement | null
  if (!target) return

  const box = target.closest<HTMLElement>('.task-box')
  if (box) {
    event.preventDefault()
    const all = Array.from(readingRef.value?.querySelectorAll('.task-box') ?? [])
    toggleTaskAt(all.indexOf(box))
    return
  }

  const anchor = target.closest<HTMLElement>('.anchor-link')
  if (anchor) {
    event.preventDefault()
    scrollToAnchor(anchor.dataset.anchor ?? '')
    return
  }

  const tag = target.closest<HTMLElement>('.tag-chip')
  if (tag) {
    event.preventDefault()
    const name = tag.dataset.tag ?? ''
    if (name) emit('search-tag', name)
    return
  }

  const note = target.closest<HTMLElement>('.note-link, .wikilink-chip')
  if (note) {
    event.preventDefault()
    const noteTarget = note.dataset.noteTarget ?? ''
    const anchor = note.dataset.anchor ?? ''
    // `[[#标题]]` 是同篇跳转，不换笔记
    if (!noteTarget && anchor) {
      scrollToAnchor(anchor)
      return
    }
    const name = noteTarget || note.dataset.target || ''
    if (name) emit('open-note-link', anchor ? `${name}#${anchor}` : name)
  }
}

/** `![[图片]]` 加载失败时换成提示块；error 不冒泡，靠捕获阶段接住 */
function onReadingImageError(event: Event): void {
  const target = event.target
  if (!(target instanceof HTMLImageElement)) return
  const name = target.dataset.embed
  if (!name) return
  const box = document.createElement('span')
  box.className = 'image-missing'
  const label = name.split('/').filter(Boolean).pop() ?? name
  box.textContent = `找不到“${label}”。`
  target.replaceWith(box)
}

function toggleTaskAt(index: number): void {
  if (index < 0) return
  let seen = 0
  let changed = false
  const next = props.content.replace(
    /(^[ \t]*[-*+]\s+\[)([ xX])(\])/gm,
    (match, head: string, state: string, tail: string) => {
      if (changed) return match
      if (seen === index) {
        changed = true
        return head + (state.toLowerCase() === 'x' ? ' ' : 'x') + tail
      }
      seen += 1
      return match
    },
  )
  if (!changed) return
  emit('update:content', next)
  emit('change')
}

function scrollToAnchor(anchor: string): void {
  if (props.viewMode !== 'reading') {
    editorRef.value?.scrollToAnchor(anchor)
    return
  }
  const root = readingRef.value
  const text = anchor.trim().replace(/^\^/, '')
  if (!root || !text) return

  const block = Array.from(root.querySelectorAll<HTMLElement>('[data-block-id]'))
    .find((item) => item.dataset.blockId === text)
  if (block) {
    block.scrollIntoView({ behavior: 'smooth', block: 'start' })
    flashElement(block)
    return
  }

  const heading = Array.from(root.querySelectorAll<HTMLElement>('h1, h2, h3, h4, h5, h6'))
    .find((item) => (item.textContent ?? '').trim() === text)
  if (!heading) return
  heading.scrollIntoView({ behavior: 'smooth', block: 'start' })
  flashElement(heading)
}

/** 跳转目标闪两下，和脚注的解释一样，方便确认落在哪里 */
function flashElement(element: HTMLElement): void {
  element.classList.remove('anchor-flash')
  void element.offsetWidth
  element.classList.add('anchor-flash')
  window.setTimeout(() => element.classList.remove('anchor-flash'), 1700)
}

defineExpose({ getSelectedText, insertImageEmbed, scrollToAnchor })
</script>

<style scoped>
.editor-page { width: min(100%, 900px); margin: 0 auto; padding: 58px 48px 100px; }
.title-input { width: 100%; border: 0; background: transparent; outline: none; font-size: 34px; line-height: 1.25; font-weight: 700; color: #18181b; }
.title-input::placeholder { color: #d4d4d8; }
.editor-body { margin-top: 30px; min-height: 620px; color: #3f3f46; font-size: 16px; }
.source-editor { display: block; width: 100%; min-height: 620px; margin-top: 30px; border: 0; background: transparent; outline: none; resize: none; color: #3f3f46; font-family: Consolas, "Cascadia Code", monospace; font-size: 14px; line-height: 1.85; }
.reading-content { margin-top: 30px; color: #3f3f46; font-size: 16px; line-height: 1.9; word-break: break-word; }
.reading-content :deep(h1), .reading-content :deep(h2), .reading-content :deep(h3) { color: #1f2933; font-weight: 700; }
.reading-content :deep(h1) { margin: 30px 0 14px; font-size: 28px; }
.reading-content :deep(h2) { margin: 27px 0 12px; font-size: 22px; }
.reading-content :deep(h3) { margin: 22px 0 10px; font-size: 18px; }
.reading-content :deep(p) { margin: 0 0 15px; }
.reading-content :deep(ul), .reading-content :deep(ol) { margin: 0 0 17px 24px; }
.reading-content :deep(ul) { list-style: disc outside; }
.reading-content :deep(ol) { list-style: decimal outside; }
.reading-content :deep(li) { display: list-item; padding-left: 4px; }
.reading-content :deep(.task-list) { list-style: none; margin-left: 2px; padding-left: 0; }
.reading-content :deep(.task-list) :deep(li) { padding-left: 0; }
.reading-content :deep(.task-box) {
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
.reading-content :deep(.task-box:hover) { border-color: #a1a1aa; }
.reading-content :deep(.task-box[data-checked="true"]) { border-color: #2f8c6b; background: #2f8c6b; }
.reading-content :deep(.task-box[data-checked="true"])::after {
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
.reading-content :deep(.task-list li:has(.task-box[data-checked="true"])) {
  color: #a1a1aa;
  text-decoration: line-through;
}
.reading-content :deep(blockquote) { margin: 18px 0; border-left: 3px solid #8fc9b0; padding-left: 14px; color: #6b7280; }
.reading-content :deep(hr) { height: 0; margin: 22px 0; border: 0; border-top: 2px solid #dcdcdc; }
.reading-content :deep(pre) { max-width: 100%; overflow-x: auto; margin: 16px 0; border-radius: 6px; background: #f4f5f4; padding: 14px; font-family: Consolas, "Cascadia Code", monospace; font-size: 13px; line-height: 1.6; white-space: pre; }
.reading-content :deep(a) { color: #2f8c6b; text-decoration: underline; }
.reading-content :deep(code) { border-radius: 4px; background: #f1f1ef; padding: 2px 5px; font-family: Consolas, monospace; font-size: 13px; }
.reading-content :deep(.wikilink-chip) { color: #2f8c6b; text-decoration: underline; }
.reading-content :deep(table) { display: block; max-width: 100%; overflow-x: auto; margin: 16px 0; border-collapse: collapse; }
.reading-content :deep(th), .reading-content :deep(td) { min-width: 120px; height: 40px; border: 1px solid #e4e4e7; padding: 7px 10px; text-align: left; vertical-align: top; }
.reading-content :deep(th) { background: #f7f7f5; font-weight: 600; }
.reading-content :deep(img) { max-width: 100%; border-radius: 6px; }
.reading-content :deep(.image-missing) {
  display: block;
  margin: 10px 0;
  border-radius: 10px;
  background: #f7f7f6;
  padding: 22px;
  color: #9a9a9e;
  font-size: 13px;
  text-align: center;
}
.reading-content :deep(.math-block) { margin: 14px 0; overflow-x: auto; text-align: center; }
.reading-content :deep(mark) { border-radius: 3px; background: #fff3b0; padding: 0 2px; }
.reading-content :deep(.hl-red) { background: #fecaca; }
.reading-content :deep(.hl-orange) { background: #fed7aa; }
.reading-content :deep(.hl-yellow) { background: #fef08a; }
.reading-content :deep(.hl-green) { background: #bbf7d0; }
.reading-content :deep(.hl-blue) { background: #bfdbfe; }
.reading-content :deep(.hl-purple) { background: #e9d5ff; }
.reading-content :deep(.ta-center) { text-align: center; }
.reading-content :deep(.ta-right) { text-align: right; }
.reading-content :deep(.tag-chip) {
  display: inline-block;
  border-radius: 5px;
  background: #eef6f1;
  padding: 0 5px;
  color: #2f8c6b;
  font-size: .92em;
  line-height: 1.6;
  cursor: pointer;
}
.reading-content :deep(.tag-chip:hover) { background: #dcefe4; }
.reading-content :deep(.footnote-ref) { font-size: .75em; line-height: 0; vertical-align: super; }
.reading-content :deep(.footnote-ref a) { color: #2f8c6b; padding: 0 2px; text-decoration: none; }
.reading-content :deep(.footnote-section) { margin-top: 30px; color: #71717a; font-size: 13px; line-height: 1.8; }
.reading-content :deep(.footnote-section hr) { margin: 0 0 12px; border-top: 1px solid #e4e4e7; }
.reading-content :deep(.footnote-section ol) { margin: 0 0 0 22px; }
.reading-content :deep(.footnote-section li) { margin: 4px 0; }
.reading-content :deep(.footnote-section li:target) {
  border-radius: 4px;
  background: #fdf6d8;
  animation: footnote-target-flash 1.8s ease-out;
}
@keyframes footnote-target-flash {
  0%, 18%, 36% { background-color: #fde68a; }
  9%, 27%, 100% { background-color: #fdf6d8; }
}
.reading-content :deep(.anchor-flash) {
  border-radius: 4px;
  animation: anchor-flash 1.7s ease-out;
}
@keyframes anchor-flash {
  0%, 22%, 44% { background-color: #fde68a; }
  11%, 33%, 100% { background-color: transparent; }
}
</style>
