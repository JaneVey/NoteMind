<template>
  <main class="flex min-w-0 flex-1 flex-col bg-white">
    <EditorToolbar
      :view-mode="viewMode"
      @run-command="runRichCommand"
      @format-block="formatRichBlock"
      @select-block="formatRichBlock"
      @align="runRichCommand"
      @apply-color="applyRichColor"
      @insert-link="insertRichLink"
      @insert-wiki-link="insertWikiLink"
      @insert-todo="insertTodo"
      @insert-horizontal-rule="insertHorizontalRule"
      @toggle-find="showFindPanel = !showFindPanel"
      @toggle-mode="toggleViewMode"
    />

    <FindPanel v-if="showFindPanel" @close="showFindPanel = false" />

    <article class="min-h-0 flex-1 overflow-y-auto bg-white">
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
        <div
          v-if="viewMode === 'writing'"
          ref="richEditorRef"
          class="rich-editor"
          contenteditable="true"
          spellcheck="false"
          data-placeholder="开始记录你的想法..."
          @input="onRichInput"
          @keydown="onRichKeydown"
          @blur="closeLinkQuery"
        />
        <textarea
          v-else-if="viewMode === 'source'"
          ref="sourceEditorRef"
          :value="content"
          class="source-editor"
          spellcheck="false"
          @compositionstart="composing = true"
          @compositionend="onCompositionEnd"
          @input="onSourceInput"
        />
        <section v-else ref="readingRef" class="reading-content" v-html="renderedNoteContent" />
      </div>
    </article>

    <div v-if="linkQuery" class="link-suggest" :style="linkMenuStyle">
      <button
        v-for="(candidate, index) in linkMatches"
        :key="candidate.id"
        class="link-suggest-item"
        :class="index === linkActiveIndex ? 'link-suggest-item-active' : ''"
        @mousedown.prevent="chooseLink(candidate)"
      >
        <span class="link-suggest-title">{{ candidate.title }}</span>
        <small v-if="candidate.duplicate && candidate.path">{{ candidate.path }}</small>
      </button>
      <p v-if="!linkMatches.length" class="link-suggest-empty">没有匹配的笔记</p>
    </div>
  </main>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import type { Id } from '@/types/common'
import { renderMarkdown, renderRichHtml } from '@/utils/markdown'
import EditorToolbar from './EditorToolbar.vue'
import FindPanel from './FindPanel.vue'
import type { LinkCandidate, ViewMode } from './types'

/**
 * 编辑器主区：工具栏 + 查找面板 + 标题输入 + 正文编辑（三种视图模式）。
 *
 * <p>标题用 `commit-title` 在失焦或回车时提交，正文通过 `v-model:content` 双向同步，
 * 内容变化后 emit `change` 通知容器（容器负责未保存标记与防抖保存）。
 *
 * <p>切换视图模式要用两个 watcher：`viewMode` 由容器持有，只能靠 prop 变化感知。
 * 渲染前（默认 pre）把富文本写回 Markdown —— 此刻旧的 contenteditable 还在；
 * 渲染后（post）把 Markdown 渲染进富文本 —— 此刻新元素才挂载。顺序不能调换。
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
}>()

const showFindPanel = ref(false)
const richEditorRef = ref<HTMLElement | null>(null)
const sourceEditorRef = ref<HTMLTextAreaElement | null>(null)
const readingRef = ref<HTMLElement | null>(null)
/** 输入法组字中：组字过程不写回模型 */
const composing = ref(false)
/** 标题草稿：失焦或回车时才提交给页面容器 */
const titleDraft = ref(props.title)

watch(() => props.title, (value) => {
  titleDraft.value = value
})

const renderedNoteContent = computed(() => renderMarkdown(props.content))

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
  else if (event.target instanceof HTMLInputElement) onTitleDraftInput(event)
}

function switchToWriting(): void {
  emit('update:viewMode', 'writing')
}

function toggleViewMode(): void {
  emit('update:viewMode', props.viewMode === 'writing' ? 'reading' : 'writing')
}

function focusEditor(): void {
  if (props.viewMode === 'writing') richEditorRef.value?.focus()
  else if (props.viewMode === 'source') sourceEditorRef.value?.focus()
}

function runRichCommand(command: string, value?: string): void {
  if (props.viewMode !== 'writing') {
    switchToWriting()
    nextTick(() => runRichCommand(command, value))
    return
  }
  richEditorRef.value?.focus()
  document.execCommand(command, false, value)
  syncRichEditor()
}

function formatRichBlock(tag: string): void {
  runRichCommand('formatBlock', tag)
}

function applyRichColor(command: string, color: string): void {
  runRichCommand(command, color)
}

function insertTodo(): void {
  if (props.viewMode !== 'writing') {
    switchToWriting()
    nextTick(insertTodo)
    return
  }
  richEditorRef.value?.focus()
  document.execCommand('insertHTML', false, '<p><input type="checkbox" contenteditable="false"> 待办事项</p>')
  syncRichEditor()
}

function insertHorizontalRule(): void {
  if (props.viewMode !== 'writing') {
    switchToWriting()
    nextTick(insertHorizontalRule)
    return
  }
  richEditorRef.value?.focus()
  document.execCommand('insertHorizontalRule')
  syncRichEditor()
}

function insertRichLink(): void {
  const url = window.prompt('输入链接地址')
  if (url) runRichCommand('createLink', url)
}

function insertWikiLink(): void {
  if (props.viewMode !== 'writing') {
    switchToWriting()
    nextTick(insertWikiLink)
    return
  }
  const editor = richEditorRef.value
  if (!editor) return
  editor.focus()
  document.execCommand('insertText', false, '[[')
  syncRichEditor()
  updateLinkQuery()
}

function syncRichEditor(): void {
  if (!richEditorRef.value) return
  emit('update:content', richHtmlToMarkdown(richEditorRef.value.innerHTML))
  emit('change')
}

interface LinkQueryState {
  node: Text
  start: number
  end: number
  query: string
}

const linkQuery = ref<LinkQueryState | null>(null)
const linkActiveIndex = ref(0)
const linkMenuStyle = ref<Record<string, string>>({})

const linkMatches = computed<LinkCandidate[]>(() => {
  const state = linkQuery.value
  if (!state) return []
  const needle = state.query.trim().toLowerCase()
  return props.linkCandidates
    .filter((candidate) => {
      if (!needle) return true
      const fullPath = candidate.path ? `${candidate.path}/${candidate.title}` : candidate.title
      return fullPath.toLowerCase().includes(needle)
        || candidate.title.toLowerCase().includes(needle)
    })
    .slice(0, 12)
})

/** 光标前是 `[[查询词` 时弹出候选，否则关闭 */
function updateLinkQuery(): void {
  if (props.viewMode !== 'writing') {
    linkQuery.value = null
    return
  }
  const selection = window.getSelection()
  if (!selection || selection.rangeCount === 0 || !selection.isCollapsed) {
    linkQuery.value = null
    return
  }
  const range = selection.getRangeAt(0)
  const node = range.startContainer
  if (node.nodeType !== Node.TEXT_NODE || !richEditorRef.value?.contains(node)) {
    linkQuery.value = null
    return
  }
  const before = (node.textContent ?? '').slice(0, range.startOffset)
  const match = before.match(/\[\[([^\[\]\n]*)$/)
  if (!match) {
    linkQuery.value = null
    return
  }

  linkQuery.value = {
    node: node as Text,
    start: range.startOffset - match[0].length,
    end: range.startOffset,
    query: match[1],
  }
  linkActiveIndex.value = 0
  const rect = range.getBoundingClientRect()
  linkMenuStyle.value = {
    left: `${Math.min(rect.left, window.innerWidth - 310)}px`,
    top: `${rect.bottom + 6}px`,
  }
}

function closeLinkQuery(): void {
  linkQuery.value = null
}

function chooseLink(candidate: LinkCandidate): void {
  const state = linkQuery.value
  if (!state) return

  const linkText = candidate.duplicate
    ? (candidate.path ? `${candidate.path}/${candidate.title}` : `/${candidate.title}`)
    : candidate.title
  const range = document.createRange()
  range.setStart(state.node, state.start)
  range.setEnd(state.node, state.end)
  range.deleteContents()
  const textNode = document.createTextNode(`[[${linkText}]] `)
  range.insertNode(textNode)

  const selection = window.getSelection()
  if (selection) {
    const after = document.createRange()
    after.setStart(textNode, textNode.length)
    after.collapse(true)
    selection.removeAllRanges()
    selection.addRange(after)
  }

  linkQuery.value = null
  richEditorRef.value?.focus()
  syncRichEditor()
}

function moveLinkSelection(step: number): void {
  if (!linkMatches.value.length) return
  linkActiveIndex.value = (linkActiveIndex.value + step + linkMatches.value.length)
    % linkMatches.value.length
}

function onRichKeydown(event: KeyboardEvent): void {
  if (!linkQuery.value || event.isComposing) return
  if (event.key === 'ArrowDown') {
    event.preventDefault()
    moveLinkSelection(1)
    return
  }
  if (event.key === 'ArrowUp') {
    event.preventDefault()
    moveLinkSelection(-1)
    return
  }
  if ((event.key === 'Enter' || event.key === 'Tab') && !event.shiftKey) {
    event.preventDefault()
    const candidate = linkMatches.value[linkActiveIndex.value]
    if (candidate) chooseLink(candidate)
    return
  }
  if (event.key === 'Escape') {
    event.preventDefault()
    closeLinkQuery()
  }
}

function onRichInput(): void {
  syncRichEditor()
  updateLinkQuery()
}

function loadRichEditor(): void {
  if (richEditorRef.value) richEditorRef.value.innerHTML = renderRichHtml(props.content)
}

/** 外部改写正文（例如改名后同步更新了源文档）时重载写作模式 */
function reloadContent(): void {
  if (props.viewMode === 'writing') loadRichEditor()
}

function richHtmlToMarkdown(html: string): string {
  const documentNode = new DOMParser().parseFromString(html, 'text/html')
  const serialize = (node: Node): string => {
    if (node.nodeType === Node.TEXT_NODE) return node.textContent || ''
    if (node.nodeType !== Node.ELEMENT_NODE) return ''
    const element = node as HTMLElement
    const content = Array.from(element.childNodes).map(serialize).join('')
    if (element.classList.contains('wikilink-chip')) {
      return `[[${(element as HTMLElement).dataset.target || element.textContent || ''}]]`
    }

    switch (element.tagName) {
      case 'BR': return '\n'
      case 'H1': return `# ${content.trim()}\n\n`
      case 'H2': return `## ${content.trim()}\n\n`
      case 'H3': return `### ${content.trim()}\n\n`
      case 'P':
      case 'DIV': return `${content.trim()}\n\n`
      case 'STRONG':
      case 'B': return `**${content}**`
      case 'EM':
      case 'I': return `*${content}*`
      case 'S':
      case 'STRIKE': return `~~${content}~~`
      case 'CODE': return `\`${content}\``
      case 'A': return `[${content}](${element.getAttribute('href') || ''})`
      case 'LI': return content
      case 'UL': return Array.from(element.children).map((item) => `- ${serialize(item).trim()}`).join('\n') + '\n\n'
      case 'OL': return Array.from(element.children).map((item, itemIndex) => `${itemIndex + 1}. ${serialize(item).trim()}`).join('\n') + '\n\n'
      case 'BLOCKQUOTE': return `> ${content.trim()}\n\n`
      case 'PRE': return `\`\`\`\n${element.textContent?.trim() || ''}\n\`\`\`\n\n`
      default: return content
    }
  }
  return Array.from(documentNode.body.childNodes).map(serialize).join('').replace(/\n{3,}/g, '\n\n').trim()
}

// 进入写作模式：DOM 更新完再把 Markdown 渲染进富文本编辑器
watch(() => props.viewMode, (mode) => {
  if (mode === 'writing') loadRichEditor()
}, { flush: 'post' })

// 离开写作模式：先把富文本内容写回 Markdown（此刻旧的 contenteditable 还在）
watch(() => props.viewMode, (_mode, previousMode) => {
  if (previousMode === 'writing') syncRichEditor()
})

// 切换笔记：重新载入正文并把焦点放回编辑器
watch(() => props.noteId, () => {
  nextTick(() => {
    loadRichEditor()
    focusEditor()
  })
})

onMounted(() => {
  nextTick(loadRichEditor)
})

/**
 * 取当前选中的正文，供侧边栏 AI 作为优先上下文。
 *
 * <p>返回 {@code null} 表示选区已经离开正文（例如焦点移到了侧边栏输入框），
 * 调用方应保留上一次的选中内容；返回空串表示焦点还在正文里但没选中东西，应当清空。
 * 这两种情况在 {@code window.getSelection()} 里都表现为空，必须区分开。
 */
function getSelectedText(): string | null {
  if (props.viewMode === 'source') {
    const textarea = sourceEditorRef.value
    if (!textarea) return ''
    return textarea.value.slice(textarea.selectionStart, textarea.selectionEnd).trim()
  }

  const container = props.viewMode === 'writing' ? richEditorRef.value : readingRef.value
  const selection = window.getSelection()
  if (!container || !selection || !selection.anchorNode) return ''
  if (!container.contains(selection.anchorNode)) return null
  return selection.isCollapsed ? '' : selection.toString().trim()
}

defineExpose({ getSelectedText, reloadContent })

</script>

<style scoped>
.editor-page { width: min(100%, 900px); margin: 0 auto; padding: 58px 48px 100px; }
.title-input { width: 100%; border: 0; background: transparent; outline: none; font-size: 34px; line-height: 1.25; font-weight: 700; color: #18181b; }
.title-input::placeholder { color: #d4d4d8; }
.rich-editor { min-height: 620px; margin-top: 30px; outline: none; color: #3f3f46; font-size: 16px; line-height: 1.9; }
.rich-editor:empty::before { content: attr(data-placeholder); color: #c4c4c8; pointer-events: none; }
.rich-editor :deep(h1), .rich-editor :deep(h2), .rich-editor :deep(h3) { color: #1f2933; font-weight: 700; }.rich-editor :deep(h1) { margin: 30px 0 14px; font-size: 28px; }.rich-editor :deep(h2) { margin: 27px 0 12px; font-size: 22px; }.rich-editor :deep(h3) { margin: 22px 0 10px; font-size: 18px; }
.rich-editor :deep(p) { margin: 0 0 15px; }.rich-editor :deep(ul), .rich-editor :deep(ol) { margin: 0 0 17px 24px; }.rich-editor :deep(li) { padding-left: 4px; }.rich-editor :deep(blockquote) { margin: 18px 0; border-left: 3px solid #8fc9b0; padding-left: 14px; color: #6b7280; }.rich-editor :deep(pre) { margin: 16px 0; border-radius: 6px; background: #f4f5f4; padding: 14px; font-family: Consolas, "Cascadia Code", monospace; font-size: 13px; line-height: 1.6; }
.rich-editor :deep(code) { border-radius: 4px; background: #f1f1ef; padding: 2px 5px; font-family: Consolas, monospace; font-size: 13px; }.rich-editor :deep(.wikilink-chip) { display: inline-flex; align-items: center; border-radius: 4px; background: #e8f5ee; padding: 1px 5px; color: #267653; font-size: .92em; }
.link-suggest { position: fixed; z-index: 320; width: 292px; max-height: 280px; overflow-y: auto; border: 1px solid #e4e4e7; border-radius: 10px; background: #fff; padding: 5px; box-shadow: 0 16px 40px rgba(24, 24, 27, .18); }
.link-suggest-item { display: flex; width: 100%; flex-direction: column; align-items: flex-start; gap: 2px; border-radius: 6px; padding: 7px 9px; text-align: left; color: #3f3f46; }
.link-suggest-item-active, .link-suggest-item:hover { background: #eef7f2; color: #1f7253; }
.link-suggest-title { width: 100%; overflow: hidden; font-size: 13px; text-overflow: ellipsis; white-space: nowrap; }
.link-suggest-item small { width: 100%; overflow: hidden; color: #a1a1aa; font-size: 11px; text-overflow: ellipsis; white-space: nowrap; }
.link-suggest-empty { padding: 10px; color: #a1a1aa; font-size: 12px; text-align: center; }
.source-editor { display: block; width: 100%; min-height: 620px; margin-top: 30px; resize: none; border: 1px solid #e7e7e7; border-radius: 6px; background: #fafafa; padding: 16px; outline: none; color: #3f3f46; font-family: Consolas, "Cascadia Code", monospace; font-size: 14px; line-height: 1.75; }
.reading-content { margin-top: 30px; color: #3f3f46; font-size: 16px; line-height: 1.9; }
.reading-content :deep(h1) { margin: 28px 0 12px; font-size: 27px; color: #18181b; }
.reading-content :deep(h2) { margin: 24px 0 10px; font-size: 21px; color: #27272a; }
.reading-content :deep(h3) { margin: 20px 0 8px; font-size: 17px; color: #3f3f46; }
.reading-content :deep(p) { margin: 0 0 14px; }
.reading-content :deep(li) { margin-left: 20px; }
.reading-content :deep(blockquote) { margin: 14px 0; border-left: 3px solid #94cdb5; padding-left: 14px; color: #71717a; }
.reading-content :deep(code) { border-radius: 4px; background: #f1f1ef; padding: 2px 5px; font-family: Consolas, monospace; font-size: 13px; }
@media (max-width: 1180px) { .editor-page { padding-left: 32px; padding-right: 32px; } }
</style>
