<template>
  <main class="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-white">
    <EditorToolbar
      :view-mode="viewMode"
      :format-state="formatState"
      :format-painter-active="painter !== null"
      @run-command="runRichCommand"
      @clear-format="clearFormatting"
      @toggle-format-painter="toggleFormatPainter"
      @format-block="formatRichBlock"
      @select-block="formatRichBlock"
      @align="runRichCommand"
      @apply-color="applyRichColor"
      @insert-link="insertRichLink"
      @insert-image="insertImage"
      @insert-table="insertTable"
      @export-markdown="exportMarkdown"
      @insert-wiki-link="insertWikiLink"
      @insert-todo="insertTodo"
      @insert-horizontal-rule="insertHorizontalRule"
      @toggle-find="showFindPanel = !showFindPanel"
      @toggle-mode="toggleViewMode"
    />

    <FindPanel v-if="showFindPanel" @close="showFindPanel = false" />

    <InsertLinkDialog
      v-if="linkDialog"
      :text="linkDialog.text"
      :link="linkDialog.link"
      @close="linkDialog = null"
      @confirm="confirmLink"
    />

    <template v-if="hoveredTable">
      <button
        v-if="showAddRow"
        class="table-add-btn"
        title="在下方新增行"
        :style="{ top: `${hoveredTable.bottom + 6}px`, left: `${(hoveredTable.left + hoveredTable.right) / 2 - 12}px` }"
        @mousedown.prevent
        @click="addTableRow"
      >+</button>
      <button
        v-if="showAddColumn"
        class="table-add-btn"
        title="在右侧新增列"
        :style="{ top: `${(hoveredTable.top + hoveredTable.bottom) / 2 - 12}px`, left: `${hoveredTable.right + 6}px` }"
        @mousedown.prevent
        @click="addTableColumn"
      >+</button>
    </template>

    <div
      v-if="cellToolbar"
      class="cell-toolbar"
      :style="{ top: `${cellToolbar.top}px`, left: `${cellToolbar.left}px` }"
    >
      <button @mousedown.prevent @click="clearSelectedCells">清空选中的单元格</button>
      <button @mousedown.prevent @click="deleteSelectedCells">删除选中的单元格</button>
    </div>

    <button
      v-for="bar in codeBars"
      v-show="bar.index === hoveredPreIndex"
      :key="bar.index"
      class="code-copy-btn"
      :class="bar.language ? 'code-copy-btn-label' : ''"
      :style="{ top: `${bar.top + 8}px`, right: `${bar.offsetRight}px` }"
      title="复制代码"
      @mousedown.prevent
      @click="copyCodeAt(bar.index)"
    >
      <span v-if="bar.language">{{ languageLabel(bar.language) }}</span>
      <Copy v-else class="h-4 w-4" />
    </button>

    <article ref="articleRef" class="min-h-0 flex-1 overflow-y-auto bg-white" @scroll="onArticleScroll">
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
          @click="onRichClick"
          @keydown="onRichKeydown"
          @mousedown="onRichMouseDown"
          @mousemove="onRichMouseMove"
          @mouseup="onRichMouseUp"
          @blur="onRichBlur"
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
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { Copy } from 'lucide-vue-next'
import { useToast } from '@/composables/useToast'
import { uploadImage } from '@/api/file'
import type { Id } from '@/types/common'
import { renderMarkdown, renderRichHtml, highlightCode, languageLabel, taskBoxHtml } from '@/utils/markdown'
import EditorToolbar from './EditorToolbar.vue'
import FindPanel from './FindPanel.vue'
import InsertLinkDialog from './InsertLinkDialog.vue'
import type { EditorFormatState, LinkCandidate, ViewMode } from './types'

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
const toast = useToast()
const linkDialog = ref<{ text: string; link: string } | null>(null)
/** 打开弹窗前保存的选区；弹窗输入时会失焦，插回正文前要先恢复 */
let savedRange: Range | null = null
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
  const editor = richEditorRef.value
  editor?.focus()

  // 待办与项目符号/数字符号互斥：点列表命令先把待办标记去掉，再切列表
  if ((command === 'insertUnorderedList' || command === 'insertOrderedList') && editor) {
    const target = elementAtSelection(editor)
    if (target?.closest('ul.task-list')) {
      for (const block of selectedBlocks(editor)) setTaskBlock(block, false)
      // 去掉待办后如果还是一条列表项，项目符号本来就是它，不用再执行一次
      const stillListItem = elementAtSelection(editor)?.closest('li')
      if (!(command === 'insertUnorderedList' && stillListItem)) {
        document.execCommand(command, false, value)
      }
      syncRichEditor()
      refreshFormatState()
      return
    }
  }

  document.execCommand(command, false, value)
  syncRichEditor()
  refreshFormatState()
}

function formatRichBlock(tag: string): void {
  // 代码块也是块级内容，放进引用里会被序列化成引用文字
  if (tag === 'pre' && props.viewMode === 'writing') {
    const editor = richEditorRef.value
    if (editor) ensureOutsideBlockquote(editor)
  }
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
  const editor = richEditorRef.value
  if (!editor) return
  editor.focus()
  const selection = window.getSelection()
  if (!selection || selection.rangeCount === 0) return

  // 一、选中了文字：选中的每一块整体切换；已经是待办就取消
  if (!selection.isCollapsed) {
    const blocks = selectedBlocks(editor)
    if (blocks.length) {
      const allTask = blocks.every((block) => block.closest('ul.task-list'))
      let last: HTMLElement | null = null
      for (const block of blocks) {
        const result = setTaskBlock(block, !allTask)
        if (result) last = result
      }
      mergeAdjacentTaskLists(editor)
      // 换掉 DOM 之后选区就失效了，必须显式放回去；否则浏览器会把光标丢到上一段末尾
      if (last) placeCaretAtEnd(last)
      syncRichEditor()
      refreshFormatState()
      return
    }
  }

  const element = elementAtSelection(editor)
  // 选区不在正文里就什么都不做 —— 否则会追加到末尾，看起来像「凭空多出一个空待办」
  if (!element) return
  const block = element.closest<HTMLElement>(PAINTER_BLOCKS) ?? null

  // 二、光标在某一段文字里：整段切换
  if (block && block !== editor && block.textContent?.trim()) {
    const result = setTaskBlock(block, !block.closest('ul.task-list'))
    mergeAdjacentTaskLists(editor)
    if (result) placeCaretAtEnd(result)
    syncRichEditor()
    refreshFormatState()
    return
  }

  // 三、光标在空行上
  const currentItem = block?.tagName === 'LI' ? block : null
  if (currentItem && currentItem.parentElement?.classList.contains('task-list')) {
    const previousItem = currentItem.previousElementSibling as HTMLElement | null
    const removed = cancelTaskBlock(currentItem)
    if (removed && previousItem) placeCaretAtEnd(previousItem)
    else if (removed) placeCaretAtStart(editor)
    syncRichEditor()
    refreshFormatState()
    return
  }
  const list = document.createElement('ul')
  list.className = 'task-list'
  const item = document.createElement('li')
  item.className = 'task'
  item.innerHTML = `${taskBoxHtml(false)} `
  list.appendChild(item)
  if (block && block !== editor) block.replaceWith(list)
  else editor.appendChild(list)
  placeCaretAtEnd(item)
  syncRichEditor()
  refreshFormatState()
}

/** @return 是否把整项删掉了（空待办才会） */
function cancelTaskBlock(item: HTMLElement): boolean {
  // 复选框本身也是一个字符，判断「空」时要先把它排除
  const hasText = (item.textContent ?? '').replace(/[☐☑]/g, '').trim().length > 0
  if (hasText) {
    setTaskBlock(item, false)
    return false
  }
  const list = item.parentElement
  item.remove()
  if (list && list.tagName === 'UL' && !list.children.length) list.remove()
  return true
}

/** 相邻的任务列表合成一个，避免整段转换后每段各成一个列表 */
function mergeAdjacentTaskLists(editor: HTMLElement): void {
  editor.querySelectorAll<HTMLElement>('ul.task-list').forEach((list) => {
    const previous = list.previousElementSibling
    if (previous instanceof HTMLElement && previous.tagName === 'UL' && previous.classList.contains('task-list')) {
      while (list.firstChild) previous.appendChild(list.firstChild)
      list.remove()
    }
  })
}

function insertHorizontalRule(): void {
  if (props.viewMode !== 'writing') {
    switchToWriting()
    nextTick(insertHorizontalRule)
    return
  }
  const editor = richEditorRef.value
  if (!editor) return
  ensureOutsideBlockquote(editor)
  editor.focus()
  document.execCommand('insertHorizontalRule')
  syncRichEditor()
}

function insertRichLink(): void {
  if (props.viewMode !== 'writing') {
    switchToWriting()
    nextTick(insertRichLink)
    return
  }
  savedRange = window.getSelection()?.rangeCount ? window.getSelection()!.getRangeAt(0).cloneRange() : null
  linkDialog.value = { text: window.getSelection()?.toString().trim() ?? '', link: '' }
}

/** 确认链接：先把打开弹窗前的选区放回去，否则会插到别处 */
function confirmLink(text: string, link: string): void {
  const dialog = linkDialog.value
  linkDialog.value = null
  const editor = richEditorRef.value
  if (!editor || !dialog) return
  editor.focus()
  if (savedRange) {
    const selection = window.getSelection()
    selection?.removeAllRanges()
    selection?.addRange(savedRange)
    savedRange = null
  }
  const html = `<a href="${escapeAttr(link)}" target="_blank" rel="noopener">${escapeText(text)}</a>`
  runRichCommand('insertHTML', html)
}

function escapeAttr(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')
}

function escapeText(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

function insertImage(): void {
  if (props.viewMode !== 'writing') {
    switchToWriting()
    nextTick(insertImage)
    return
  }
  const picker = document.createElement('input')
  picker.type = 'file'
  picker.accept = 'image/*'
  picker.onchange = async () => {
    const file = picker.files?.[0]
    if (!file) return
    if (!file.type.startsWith('image/')) {
      toast.error('只能插入图片文件')
      return
    }
    try {
      const { url } = await uploadImage(file, 'note-image')
      runRichCommand('insertImage', url)
      // 图片插完后在它下面补一个空段落并移过去：否则光标停在图片上方，
      // 滚动条不触发，下方内容被顶出可视区
      const editor = richEditorRef.value
      const container = elementAtSelection(editor ?? document.body)?.closest('p')
        ?? elementAtSelection(editor ?? document.body)
      if (editor && container && editor.contains(container)) {
        const paragraph = document.createElement('p')
        paragraph.innerHTML = '<br>'
        container.after(paragraph)
        placeCaretAtStart(paragraph)
        revealInArticle(paragraph)
        // 图片加载完才有真实高度，加载后再补一次，确保它在视野里
        const image = container.querySelector('img')
        if (image && !image.complete) {
          image.addEventListener('load', () => revealInArticle(paragraph), { once: true })
        }
        syncRichEditor()
      }
    } catch (error) {
      console.error('图片上传失败', error)
      toast.error('图片上传失败，请重试')
    }
  }
  picker.click()
}

function insertTable(payload: { rows: number; cols: number }): void {
  if (props.viewMode !== 'writing') {
    switchToWriting()
    nextTick(() => insertTable(payload))
    return
  }
  const editor = richEditorRef.value
  if (!editor) return
  ensureOutsideBlockquote(editor)
  editor.focus()
  const cols = Math.max(1, payload.cols)
  const rows = Math.max(1, payload.rows)
  const head = '<tr>' + '<th>&nbsp;</th>'.repeat(cols) + '</tr>'
  const body = ('<tr>' + '<td>&nbsp;</td>'.repeat(cols) + '</tr>').repeat(Math.max(0, rows - 1))
  document.execCommand('insertHTML', false, '<table><thead>' + head + '</thead><tbody>' + body + '</tbody></table>')
  // 表格后面补一个空段落并把光标放过去，否则光标停在表格上方、滚动条不触发
  const table = elementAtSelection(editor)?.closest('table')
  if (table) {
    const paragraph = document.createElement('p')
    paragraph.innerHTML = '<br>'
    table.after(paragraph)
    placeCaretAtStart(paragraph)
    revealInArticle(paragraph)
  }
  syncRichEditor()
  refreshFormatState()
}

/** 导出当前正文为 .md；标题里的非法文件名字符换成短横线 */
function exportMarkdown(): void {
  const base = (props.title.trim() || '未命名笔记').replace(/[\\/:*?"<>|]/g, '-')
  const blob = new Blob([props.content], { type: 'text/markdown;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = `${base}.md`
  link.click()
  URL.revokeObjectURL(url)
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
  // 内容高度变了，代码块顶栏要跟着挪
  nextTick(refreshCodeBars)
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
  // 代码块的闭合围栏已是最后一行：在它后面回车应当结束代码块，回到普通段落
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing && !linkQuery.value) {
    const editor = richEditorRef.value
    const pre = editor ? elementAtSelection(editor)?.closest('pre') : null
    if (pre && pre.dataset.editing === 'true' && isCaretOnClosingFence(pre)) {
      event.preventDefault()
      // 先把光标挪到块外的段落，再重建代码块：否则重建后浏览器会把光标塞回块里，
      // selectionchange 又把它判成编辑态
      const paragraph = document.createElement('p')
      paragraph.innerHTML = '<br>'
      pre.after(paragraph)
      placeCaretAtStart(paragraph)
      exitCodeEdit(pre)
      syncRichEditor()
      return
    }
  }

  // 代码块里 Tab 用来缩进，不能让它把焦点移走
  if (event.key === 'Tab' && !event.shiftKey && !event.isComposing) {
    const editor = richEditorRef.value
    if (editor && elementAtSelection(editor)?.closest('pre')) {
      event.preventDefault()
      document.execCommand('insertText', false, '    ')
      syncRichEditor()
      return
    }
  }

  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing && !linkQuery.value) {
    const editor = richEditorRef.value
    const element = editor ? elementAtSelection(editor) : null
    const quote = element?.closest('blockquote') ?? null

    // 光标在引用末尾时连按两次回车，视为结束引用
    if (quote && isCaretAtEndOf(quote) && Date.now() - lastQuoteEnterAt < 500) {
      event.preventDefault()
      lastQuoteEnterAt = 0
      exitBlockquote(quote)
      return
    }

    // 引用里换行不交给浏览器：它会把每行拆成独立的 blockquote，竖线就断成几截
    if (quote) {
      event.preventDefault()
      lastQuoteEnterAt = Date.now()
      document.execCommand('insertLineBreak')
      syncRichEditor()
      return
    }

    // 任务项里回车：生成下一个待办，而不是普通段落
    const item = element?.closest('li') ?? null
    if (item && item.parentElement?.classList.contains('task-list')) {
      event.preventDefault()
      insertTaskItemAfter(item)
      return
    }
  }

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
  // 正在编辑的代码块不改 DOM，其余代码块在别的段落里打字时重新上色
  const editor = richEditorRef.value
  if (editor && !elementAtSelection(editor)?.closest('pre')) {
    highlightCode(editor)
  }
}

/** 点复选框只改状态字符；正在框选时不切换，避免拖选结束时误触 */
function onRichClick(event: MouseEvent): void {
  const target = event.target
  if (!(target instanceof HTMLElement)) return

  // 点进空的代码块时选区可能没变化，selectionchange 不触发，这里补一次
  const pre = target.closest('pre')
  if (pre && pre.dataset.editing !== 'true') {
    enterCodeEdit(pre)
    return
  }

  const box = target.closest<HTMLElement>('.task-box')
  if (!box) return
  const selection = window.getSelection()
  if (selection && !selection.isCollapsed) return
  const checked = box.dataset.checked === 'true'
  box.dataset.checked = String(!checked)
  box.textContent = checked ? '☐' : '☑'
  syncRichEditor()
}

function placeCaretAtEnd(element: HTMLElement): void {
  const range = document.createRange()
  range.selectNodeContents(element)
  range.collapse(false)
  const selection = window.getSelection()
  selection?.removeAllRanges()
  selection?.addRange(range)
}

function placeCaretAtStart(element: HTMLElement): void {
  const range = document.createRange()
  range.selectNodeContents(element)
  range.collapse(true)
  const selection = window.getSelection()
  selection?.removeAllRanges()
  selection?.addRange(range)
}

function insertTaskItemAfter(item: HTMLElement): void {
  const next = document.createElement('li')
  next.className = 'task'
  next.innerHTML = `${taskBoxHtml(false)} `
  item.after(next)
  placeCaretAtEnd(next)
  syncRichEditor()
}

/** 上一次在引用里按回车的时间，用来识别「连按两次退出引用」 */
let lastQuoteEnterAt = 0

function isCaretAtEndOf(element: HTMLElement): boolean {
  const selection = window.getSelection()
  if (!selection || selection.rangeCount === 0) return false
  const range = selection.getRangeAt(0)
  if (!element.contains(range.endContainer)) return false
  const tail = document.createRange()
  tail.setStart(range.endContainer, range.endOffset)
  tail.setEndAfter(element.lastChild ?? element)
  return tail.toString().trim() === ''
}

function exitBlockquote(quote: HTMLElement): void {
  const paragraph = document.createElement('p')
  paragraph.innerHTML = '<br>'
  quote.after(paragraph)
  placeCaretAtStart(paragraph)
  syncRichEditor()
  refreshFormatState()
}

/**
 * 表格、代码块这类块级内容放进引用里，序列化后会被当成引用的文字（`> | a | b |`），
 * 重新打开就散架了。插入前先把光标挪到引用外面。
 */
function ensureOutsideBlockquote(editor: HTMLElement): void {
  const quote = elementAtSelection(editor)?.closest('blockquote')
  if (!quote) return
  const paragraph = document.createElement('p')
  paragraph.innerHTML = '<br>'
  quote.after(paragraph)
  placeCaretAtStart(paragraph)
}

/** 只保证元素在视野内，不会把文档整体跳到底部 */
function revealInArticle(element: HTMLElement | null): void {
  if (!element) return
  nextTick(() => element.scrollIntoView({ block: 'nearest' }))
}

function loadRichEditor(): void {
  if (richEditorRef.value) {
    richEditorRef.value.innerHTML = renderRichHtml(props.content)
    // 相邻代码块先合并再上色，否则会看到两块各自的高亮
    joinAdjacentCodeBlocks(richEditorRef.value)
    highlightCode(richEditorRef.value)
    nextTick(refreshCodeBars)
  }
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
    // 复选框只是一个状态字符，不能进正文
    if (element.classList.contains('task-box')) return ''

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
      case 'LI': {
        const box = element.querySelector<HTMLElement>('.task-box')
        if (box) return `${box.dataset.checked === 'true' ? '[x]' : '[ ]'} ${content.trim()}`
        return content
      }
      case 'UL': return Array.from(element.children).map((item) => `- ${serialize(item).trim()}`).join('\n') + '\n\n'
      case 'OL': return Array.from(element.children).map((item, itemIndex) => `${itemIndex + 1}. ${serialize(item).trim()}`).join('\n') + '\n\n'
      case 'HR': return '---\n\n'
      case 'BLOCKQUOTE': {
        // 引用里的换行要逐行加 `>`，否则第二行会掉出引用
        const lines = content.split('\n').map((line) => line.trim()).filter(Boolean)
        return lines.length ? `${lines.map((line) => `> ${line}`).join('\n')}\n\n` : ''
      }
      case 'PRE': {
        // 编辑态下 pre 里直接就是带围栏的原文，原样写回
        if (element.dataset.editing === 'true') {
          return `${(element.textContent ?? '').replace(/\s+$/, '')}\n\n`
        }
        const code = element.querySelector('code')
        const language = element.dataset.language
          || (code?.className || '').match(/language-([\w+#-]+)/)?.[1]
          || ''
        const text = (element.textContent ?? '').replace(/^\n+|\n+$/g, '')
        return `\`\`\`${language}\n${text}\n\`\`\`\n\n`
      }
      case 'IMG': {
        const src = element.getAttribute('src') || ''
        return `![${element.getAttribute('alt') || ''}](${src})`
      }
      case 'TABLE': {
        const rows = Array.from(element.querySelectorAll('tr'))
        if (!rows.length) return ''
        const cellsOf = (row: Element): string[] =>
          Array.from(row.children).map((cell) => serialize(cell).trim().replace(/\n+/g, ' '))
        const header = cellsOf(rows[0])
        const body = rows.slice(1).map(cellsOf)
        const width = Math.max(header.length, ...body.map((row) => row.length), 1)
        const line = (cells: string[]): string => {
          const padded = [...cells, ...Array(Math.max(0, width - cells.length)).fill('')]
          return `| ${padded.join(' | ')} |`
        }
        return [
          line(header),
          `| ${Array(width).fill('---').join(' | ')} |`,
          ...body.map(line),
        ].join('\n') + '\n\n'
      }
      default: return content
    }
  }
  return Array.from(documentNode.body.childNodes).map(serialize).join('').replace(/\n{3,}/g, '\n\n').trim()
}

/** 需要跟随选区高亮的命令；这些命令 queryCommandState 支持得比较稳定 */
const FORMAT_COMMANDS = [
  'bold', 'italic', 'underline', 'strikeThrough',
  'insertUnorderedList', 'insertOrderedList',
  'justifyLeft', 'justifyCenter', 'justifyRight', 'justifyFull',
] as const

const DEFAULT_TEXT_COLOR = '#3f3f46'

/** 代码块：编辑时露出 ``` 围栏，光标离开后渲染成高亮块，右上角出现复制按钮 */
interface CodeBar {
  index: number
  top: number
  right: number
  /** 距视口右边的距离：按钮用 right 定位，宽度随语言名变化也不会跑偏 */
  offsetRight: number
  language: string
}

const codeBars = ref<CodeBar[]>([])
const articleRef = ref<HTMLElement | null>(null)
/** 鼠标悬停在哪个代码块上，用来决定显示哪个复制按钮 */
const hoveredPreIndex = ref(-1)
/** 正在编辑（显示围栏）的代码块 */
let editingPre: HTMLElement | null = null

function codeBlocks(): HTMLElement[] {
  return Array.from(richEditorRef.value?.querySelectorAll<HTMLElement>('pre') ?? [])
}

function codeBlockAt(index: number): HTMLElement | null {
  return codeBlocks()[index] ?? null
}

function onArticleScroll(): void {
  refreshCodeBars()
  // 滚动后表格的屏幕位置变了，悬停出来的「+」先收起来
  hoveredTable.value = null
  showAddRow.value = false
  showAddColumn.value = false
}

function refreshCodeBars(): void {
  const editor = richEditorRef.value
  if (!editor || props.viewMode !== 'writing') {
    codeBars.value = []
    return
  }
  const bars: CodeBar[] = []
  codeBlocks().forEach((pre, index) => {
    const rect = pre.getBoundingClientRect()
    if (rect.bottom <= 0 || rect.top >= window.innerHeight) return
    // 编辑态下语言写在第一行围栏后面
    const language = pre.dataset.language
      || (pre.dataset.editing === 'true'
        ? (pre.textContent ?? '').split('\n')[0].replace(/^```/, '').trim()
        : '')
    bars.push({
      index,
      top: rect.top,
      right: rect.right,
      offsetRight: window.innerWidth - rect.right + 8,
      language,
    })
  })
  codeBars.value = bars
}

async function copyCodeAt(index: number): Promise<void> {
  const pre = codeBlockAt(index)
  if (!pre) return
  const raw = pre.dataset.editing === 'true'
    ? editingSource(pre)
    : (pre.querySelector('code')?.textContent ?? '')
  try {
    // 同时给出纯文本与带高亮标签的 HTML，粘贴到富文本里能保留配色
    if (navigator.clipboard?.write && typeof ClipboardItem !== 'undefined') {
      await navigator.clipboard.write([
        new ClipboardItem({
          'text/plain': new Blob([raw], { type: 'text/plain' }),
          'text/html': new Blob([`<pre>${escapeText(raw)}</pre>`], { type: 'text/html' }),
        }),
      ])
    } else {
      await navigator.clipboard.writeText(raw)
    }
    toast.success('代码已复制')
  } catch (error) {
    console.error('复制代码失败', error)
    toast.error('复制失败，请手动选择')
  }
}

/** 编辑态下 pre 里是围栏原文，取中间那段代码 */
function editingSource(pre: HTMLElement): string {
  const lines = (pre.textContent ?? '').split('\n')
  const start = lines[0]?.startsWith('```') ? 1 : 0
  const end = lines[lines.length - 1]?.startsWith('```') ? lines.length - 1 : lines.length
  return lines.slice(start, end).join('\n')
}

/**
 * 进入编辑态：把 `<pre><code>` 换成带围栏的纯文本。
 *
 * <p>重建 DOM 会让选区失效，所以先算出光标在代码里的字符偏移，重建后按偏移放回去。
 */
function enterCodeEdit(pre: HTMLElement): void {
  if (pre.dataset.editing === 'true') return

  const source = pre.querySelector('code')?.textContent ?? pre.textContent ?? ''
  // 光标不一定已经在块里（点空块时浏览器常把它放到外面），
  // 这时按"放到代码末尾"处理，不能因此拒绝进入编辑态
  let offset = source.length
  const selection = window.getSelection()
  if (selection && selection.rangeCount > 0) {
    const range = selection.getRangeAt(0)
    if (pre.contains(range.startContainer)) {
      const before = document.createRange()
      before.selectNodeContents(pre)
      before.setEnd(range.startContainer, range.startOffset)
      offset = before.toString().length
    }
  }

  const language = pre.dataset.language ?? ''
  const prefix = '```' + language + '\n'
  pre.dataset.editing = 'true'
  pre.textContent = prefix + source + '\n```'

  const textNode = pre.firstChild
  if (textNode && textNode.nodeType === Node.TEXT_NODE) {
    const next = document.createRange()
    next.setStart(textNode, Math.min(prefix.length + offset, (textNode as Text).length))
    next.collapse(true)
    selection?.removeAllRanges()
    selection?.addRange(next)
  }
  editingPre = pre
  syncRichEditor()
}

/** 退出编辑态：去掉围栏、重新上色 */
function exitCodeEdit(pre: HTMLElement): void {
  if (pre.dataset.editing !== 'true') return
  const lines = (pre.textContent ?? '').split('\n')
  // 围栏后面可能还留着空行（在末尾按过回车），先去掉；否则闭合围栏不在最后一行，
  // 会被当成正文内容留下来，看起来就是"代码块里又套了一层围栏"
  while (lines.length > 0 && (lines[lines.length - 1] ?? '').trim() === '') lines.pop()

  const first = (lines[0] ?? '').trim()
  const hasHead = first.startsWith('```')
  const language = hasHead ? first.slice(3).trim() : (pre.dataset.language ?? '')
  let body = hasHead ? lines.slice(1) : lines.slice()
  if (body.length > 0 && (body[body.length - 1] ?? '').trim().startsWith('```')) {
    body = body.slice(0, -1)
  }

  pre.dataset.language = language
  delete pre.dataset.editing
  pre.innerHTML = ''
  const code = document.createElement('code')
  if (language) code.className = `language-${language}`
  code.textContent = body.join('\n')
  pre.appendChild(code)

  if (editingPre === pre) editingPre = null
  const root = pre.parentElement
  if (root) {
    joinAdjacentCodeBlocks(root)
    highlightCode(root)
  }

  // 重建 DOM 后浏览器可能把光标塞回块里，那样会立刻被重新判成编辑态
  const selection = window.getSelection()
  if (selection && selection.anchorNode && pre.contains(selection.anchorNode)) {
    let next = pre.nextElementSibling as HTMLElement | null
    if (!next) {
      next = document.createElement('p')
      next.innerHTML = '<br>'
      pre.after(next)
    }
    placeCaretAtStart(next)
  }

  syncRichEditor()
  refreshCodeBars()
}

/**
 * 让相邻的代码块视觉上贴合。
 *
 * <p>它们仍是两个独立的块（各自一对围栏、各自的复制按钮），只是把中间的空段落删掉，
 * 间隙交给 CSS 处理（见 pre + pre 的样式）。
 */
function joinAdjacentCodeBlocks(root: HTMLElement): boolean {
  let changed = false
  for (let guard = 0; guard < 50; guard += 1) {
    const pres = Array.from(root.querySelectorAll<HTMLElement>('pre'))
    let did = false

    for (let i = 1; i < pres.length; i += 1) {
      const current = pres[i]
      const previous = pres[i - 1]
      if (current.dataset.editing === 'true' || previous.dataset.editing === 'true') continue

      let anchor = current.previousElementSibling as HTMLElement | null
      let removed = false
      while (anchor && anchor !== previous && anchor.tagName === 'P' && !(anchor.textContent ?? '').trim()) {
        const before = anchor.previousElementSibling as HTMLElement | null
        anchor.remove()
        anchor = before
        removed = true
      }
      if (anchor === previous && removed) {
        did = true
        changed = true
        break
      }
    }

    if (!did) break
  }
  return changed
}

function maybeExitCodeEdit(): void {
  if (editingPre) exitCodeEdit(editingPre)
}

/** 光标是否停在闭合围栏那一行（代码块的最后一个换行之后） */
function isCaretOnClosingFence(pre: HTMLElement): boolean {
  const selection = window.getSelection()
  if (!selection || selection.rangeCount === 0) return false
  const range = selection.getRangeAt(0)
  const before = document.createRange()
  before.selectNodeContents(pre)
  before.setEnd(range.startContainer, range.startOffset)
  const text = pre.textContent ?? ''
  return before.toString().length >= text.lastIndexOf('\n') + 1
}

/** 表格：悬停时在下方/右侧露出「+」，拖选单元格后浮出操作条 */
interface TableFrame {
  index: number
  top: number
  left: number
  right: number
  bottom: number
  /** 最后一行上边：鼠标进到这一行以下才露出「加行」 */
  lastRowTop: number
  /** 右侧「加列」的触发线：从这里往右到可见右边缘 */
  rightTriggerX: number
}

interface CellRange {
  tableIndex: number
  top: number
  left: number
  bottom: number
  right: number
}

const hoveredTable = ref<TableFrame | null>(null)
/** 鼠标在最后一行 / 最右一列附近时才露出对应的「+」 */
const showAddRow = ref(false)
const showAddColumn = ref(false)
const cellRange = ref<CellRange | null>(null)
const cellAnchor = ref<{ row: number; col: number } | null>(null)
const draggingCells = ref(false)
const cellToolbar = ref<{ top: number; left: number } | null>(null)

function tablesInEditor(): HTMLTableElement[] {
  const editor = richEditorRef.value
  return editor ? Array.from(editor.querySelectorAll<HTMLTableElement>('table')) : []
}

/**
 * 表格的实际可视范围。
 *
 * <p>表格是 `display: block` 的横向滚动容器，元素矩形等于容器宽度，不是表格内容宽度；
 * 直接用元素矩形会把「+」放到容器边缘外面去。
 */
function tableFrameOf(table: HTMLTableElement): TableFrame {
  const tableRect = table.getBoundingClientRect()
  const rows = Array.from(table.rows)
  const firstRow = rows[0]
  const lastRow = rows[rows.length - 1]
  const firstCell = firstRow?.children[0] as HTMLElement | undefined

  let right = tableRect.left
  rows.forEach((row) => {
    const lastCell = row.children[row.children.length - 1] as HTMLElement | undefined
    if (lastCell) right = Math.max(right, lastCell.getBoundingClientRect().right)
  })
  const visibleRight = Math.min(right, tableRect.right)

  // 右侧触发区宽度按「一整格」算：最后一列可能只露出一条缝，但触发区仍是一格宽
  let lastColumnWidth = 120
  const firstRowCells = firstRow ? Array.from(firstRow.children) : []
  for (const cell of firstRowCells) {
    const rect = (cell as HTMLElement).getBoundingClientRect()
    if (rect.left <= visibleRight && rect.right >= visibleRight - 0.5) {
      lastColumnWidth = rect.width
      break
    }
  }

  return {
    index: tablesInEditor().indexOf(table),
    top: firstRow ? firstRow.getBoundingClientRect().top : tableRect.top,
    left: firstCell ? firstCell.getBoundingClientRect().left : tableRect.left,
    right: visibleRight,
    bottom: lastRow ? lastRow.getBoundingClientRect().bottom : tableRect.bottom,
    lastRowTop: lastRow ? lastRow.getBoundingClientRect().top : tableRect.top,
    rightTriggerX: visibleRight - lastColumnWidth,
  }
}

function cellPositionOf(cell: HTMLElement): { row: number; col: number; table: HTMLTableElement } | null {
  const table = cell.closest('table') as HTMLTableElement | null
  const row = cell.parentElement as HTMLTableRowElement | null
  if (!table || !row) return null
  return {
    row: Array.from(table.rows).indexOf(row),
    col: Array.from(row.children).indexOf(cell),
    table,
  }
}

function clearCellHighlight(): void {
  richEditorRef.value?.querySelectorAll('.cell-selected').forEach((cell) => cell.classList.remove('cell-selected'))
}

function resetCellSelection(): void {
  draggingCells.value = false
  cellAnchor.value = null
  cellRange.value = null
  cellToolbar.value = null
  clearCellHighlight()
}

function paintCellRange(): void {
  const range = cellRange.value
  const table = tablesInEditor()[range?.tableIndex ?? -1]
  if (!range || !table) return
  clearCellHighlight()
  let minTop = Number.POSITIVE_INFINITY
  let minLeft = Number.POSITIVE_INFINITY
  for (let r = range.top; r <= range.bottom; r += 1) {
    for (let c = range.left; c <= range.right; c += 1) {
      const cell = table.rows[r]?.children[c] as HTMLElement | undefined
      if (!cell) continue
      cell.classList.add('cell-selected')
      const rect = cell.getBoundingClientRect()
      minTop = Math.min(minTop, rect.top)
      minLeft = Math.min(minLeft, rect.left)
    }
  }
  if (Number.isFinite(minTop)) {
    cellToolbar.value = { top: Math.max(8, minTop - 46), left: minLeft }
  }
}

function onRichMouseDown(event: MouseEvent): void {
  const cell = (event.target as HTMLElement).closest('td, th') as HTMLElement | null
  if (!cell) {
    if (cellRange.value) resetCellSelection()
    return
  }
  const position = cellPositionOf(cell)
  if (!position) return
  cellAnchor.value = { row: position.row, col: position.col }
  draggingCells.value = true
  cellRange.value = null
  cellToolbar.value = null
  clearCellHighlight()
}

/** 指针是否还在表格附近（含「+」所在的那一圈） */
function isNearTable(event: MouseEvent, frame: TableFrame): boolean {
  const margin = 40
  return event.clientX >= frame.left - margin
    && event.clientX <= frame.right + margin
    && event.clientY >= frame.top - margin
    && event.clientY <= frame.bottom + margin
}

function onRichMouseMove(event: MouseEvent): void {
  const target = event.target as HTMLElement
  const pre = target.closest('pre')
  hoveredPreIndex.value = pre ? codeBlocks().indexOf(pre as HTMLElement) : -1

  const table = target.closest('table') as HTMLTableElement | null
  if (table) {
    const frame = tableFrameOf(table)
    hoveredTable.value = frame
    const inTableX = event.clientX >= frame.left && event.clientX <= frame.right + 1
    const inTableY = event.clientY >= frame.top && event.clientY <= frame.bottom
    showAddRow.value = inTableX && event.clientY >= frame.lastRowTop
    showAddColumn.value = inTableY && event.clientX >= frame.rightTriggerX
  } else if (hoveredTable.value && !isNearTable(event, hoveredTable.value)) {
    // 指针刚离开表格边缘、正往「+」移的时候不要立刻收起，否则按钮先消失、点不到
    hoveredTable.value = null
    showAddRow.value = false
    showAddColumn.value = false
  }

  if (!draggingCells.value || !cellAnchor.value) return
  const cell = target.closest('td, th') as HTMLElement | null
  if (!cell) return
  const position = cellPositionOf(cell)
  if (!position) return

  const next: CellRange = {
    tableIndex: tablesInEditor().indexOf(position.table),
    top: Math.min(cellAnchor.value.row, position.row),
    bottom: Math.max(cellAnchor.value.row, position.row),
    left: Math.min(cellAnchor.value.col, position.col),
    right: Math.max(cellAnchor.value.col, position.col),
  }
  const changed = !cellRange.value
    || cellRange.value.top !== next.top
    || cellRange.value.bottom !== next.bottom
    || cellRange.value.left !== next.left
    || cellRange.value.right !== next.right
  cellRange.value = next
  if (changed) {
    // 拖选单元格时不保留浏览器的蓝色文字选区
    window.getSelection()?.removeAllRanges()
  }
  paintCellRange()
}

function clearSelectedCells(): void {
  const range = cellRange.value
  const table = tablesInEditor()[range?.tableIndex ?? -1]
  if (!range || !table) return
  for (let r = range.top; r <= range.bottom; r += 1) {
    for (let c = range.left; c <= range.right; c += 1) {
      const cell = table.rows[r]?.children[c] as HTMLElement | undefined
      if (cell) cell.innerHTML = ''
    }
  }
  resetCellSelection()
  syncRichEditor()
}

/**
 * 删除选中的单元格。
 *
 * <p>Markdown 表格没有"洞"，删掉的格子必须靠移行/移列补上：
 * 整行选中就删行，整列选中就删列，其余情况按清空处理。表头行只清空不删。
 */
function deleteSelectedCells(): void {
  const range = cellRange.value
  const table = tablesInEditor()[range?.tableIndex ?? -1]
  if (!range || !table) return

  const lastCol = Math.max(...Array.from(table.rows).map((row) => row.children.length)) - 1
  const lastRow = table.rows.length - 1

  if (range.left === 0 && range.right === lastCol) {
    for (let r = range.bottom; r >= range.top; r -= 1) {
      if (r === 0) {
        Array.from(table.rows[0]?.children ?? []).forEach((cell) => { cell.innerHTML = '' })
      } else {
        table.rows[r]?.remove()
      }
    }
  } else if (range.top === 0 && range.bottom === lastRow) {
    for (let r = 0; r <= lastRow; r += 1) {
      const row = table.rows[r]
      if (!row) continue
      for (let c = range.right; c >= range.left; c -= 1) row.children[c]?.remove()
    }
  } else {
    clearSelectedCells()
    return
  }

  resetCellSelection()
  syncRichEditor()
}

function addTableRow(): void {
  const table = tablesInEditor()[hoveredTable.value?.index ?? -1]
  if (!table) return
  const last = table.rows[table.rows.length - 1]
  if (!last) return
  const row = document.createElement('tr')
  for (let i = 0; i < last.children.length; i += 1) row.appendChild(document.createElement('td'))
  table.appendChild(row)
  hoveredTable.value = tableFrameOf(table)
  syncRichEditor()
}

function addTableColumn(): void {
  const table = tablesInEditor()[hoveredTable.value?.index ?? -1]
  if (!table) return
  Array.from(table.rows).forEach((row, index) => {
    row.appendChild(document.createElement(index === 0 ? 'th' : 'td'))
  })
  hoveredTable.value = tableFrameOf(table)
  syncRichEditor()
}

const formatState = ref<EditorFormatState>({
  commands: {},
  block: 'p',
  color: DEFAULT_TEXT_COLOR,
  highlight: 'transparent',
})

/**
 * 光标落在什么格式里就点亮对应按钮。
 *
 * <p>选区在编辑器之外时直接返回、保留上一次结果 —— 点工具栏按钮会让焦点离开正文，
 * 这时清空高亮反而会让按钮闪一下。
 */
function refreshFormatState(): void {
  const editor = richEditorRef.value
  const selection = document.getSelection()
  if (!editor || props.viewMode !== 'writing' || !selection || selection.rangeCount === 0) {
    maybeExitCodeEdit()
    return
  }
  const anchor = selection.anchorNode
  const target = anchor?.nodeType === Node.TEXT_NODE ? anchor.parentNode : anchor
  if (!target || !editor.contains(target)) {
    maybeExitCodeEdit()
    return
  }

  // 代码块：进去就露出围栏，出来就渲染成高亮块
  const pre = (target as HTMLElement).closest?.('pre') as HTMLElement | null
  if (pre) {
    if (editingPre && editingPre !== pre) exitCodeEdit(editingPre)
    enterCodeEdit(pre)
  } else if (editingPre) {
    exitCodeEdit(editingPre)
  }

  const commands: Record<string, boolean> = {}
  for (const command of FORMAT_COMMANDS) {
    try {
      commands[command] = document.queryCommandState(command)
    } catch {
      commands[command] = false
    }
  }
  commands.task = Boolean((target as HTMLElement).closest?.('ul.task-list'))
  // 待办与两种列表互斥：在待办行里不能同时点亮项目符号或数字符号
  if (commands.task) {
    commands.insertUnorderedList = false
    commands.insertOrderedList = false
  }
  const colors = readColors(target as HTMLElement, editor)
  formatState.value = {
    commands,
    block: readCommandValue('formatBlock').replace(/[<>]/g, '').toLowerCase(),
    color: colors.color || DEFAULT_TEXT_COLOR,
    highlight: colors.highlight,
  }
}

function readCommandValue(command: string): string {
  try {
    return String(document.queryCommandValue(command) ?? '')
  } catch {
    return ''
  }
}

function isTransparentColor(value: string): boolean {
  return !value || value === 'transparent' || value === 'rgba(0, 0, 0, 0)'
}

/**
 * 取光标处的颜色与高亮。
 *
 * <p>用计算样式而不是 queryCommandValue('hiliteColor')：后者对背景色的返回不稳定，
 * 高亮按钮下方的色条会一直停在默认值。背景色还要沿祖先向上找 —— 高亮可能加在段落上，
 * 而光标落在里面的 inline 元素上。
 */
function readColors(element: HTMLElement, editor: HTMLElement): { color: string; highlight: string } {
  const color = window.getComputedStyle(element).color
  let node: HTMLElement | null = element
  let highlight = 'transparent'
  while (node && node !== editor) {
    const background = window.getComputedStyle(node).backgroundColor
    if (!isTransparentColor(background)) {
      highlight = background
      break
    }
    node = node.parentElement
  }
  return { color, highlight }
}

/** 格式刷复制下来的样式；sticky 表示双击进入的连续模式 */
interface PainterStyle {
  commands: string[]
  color: string
  highlight: string
  listType: 'ul' | 'ol' | 'task' | null
  textAlign: string
  sticky: boolean
}

const painter = ref<PainterStyle | null>(null)

/** 光标所在元素；文字节点取父元素 */
function elementAtSelection(editor: HTMLElement): HTMLElement | null {
  const selection = window.getSelection()
  if (!selection || selection.rangeCount === 0) return null
  const node = selection.getRangeAt(0).startContainer
  const element = node.nodeType === Node.TEXT_NODE ? node.parentElement : (node as HTMLElement)
  if (!element || !editor.contains(element)) return null
  return element
}

function listTypeOf(element: HTMLElement): 'ul' | 'ol' | 'task' | null {
  const list = element.closest('li')?.parentElement
  if (!list) return null
  if (list.classList.contains('task-list')) return 'task'
  if (list.tagName === 'UL') return 'ul'
  if (list.tagName === 'OL') return 'ol'
  return null
}

const ALIGN_COMMANDS: Record<string, string> = {
  left: 'justifyLeft',
  start: 'justifyLeft',
  center: 'justifyCenter',
  right: 'justifyRight',
  justify: 'justifyFull',
}

/** @param sticky 双击进入连续模式：套用后不退出，直到再点一次 */
function toggleFormatPainter(sticky = false): void {
  if (sticky) {
    painter.value = null
    capturePainterStyle(true)
    return
  }
  if (painter.value) {
    painter.value = null
    return
  }
  capturePainterStyle(false)
}

function capturePainterStyle(sticky: boolean): void {
  if (props.viewMode !== 'writing') return
  const editor = richEditorRef.value
  if (!editor) return
  const selection = window.getSelection()
  if (!selection || selection.rangeCount === 0) {
    toast.error('把光标放到要取样的文字里')
    return
  }
  const element = elementAtSelection(editor)
  if (!element) {
    toast.error('把光标放到要取样的文字里')
    return
  }

  const style = window.getComputedStyle(element)
  const commands: string[] = []
  if (Number.parseInt(style.fontWeight, 10) >= 600) commands.push('bold')
  if (style.fontStyle === 'italic') commands.push('italic')
  const decoration = style.textDecorationLine || ''
  if (decoration.includes('underline')) commands.push('underline')
  if (decoration.includes('line-through')) commands.push('strikeThrough')

  const colors = readColors(element, editor)
  painter.value = {
    commands,
    color: colors.color,
    highlight: colors.highlight,
    listType: listTypeOf(element),
    textAlign: style.textAlign,
    sticky,
  }
}

/** 单击段落时要把整段作为目标；先选中段落内容，刷完再把光标放回段尾 */
const PAINTER_BLOCKS = 'p, li, h1, h2, h3, blockquote, pre'

/** 选区覆盖到的块级元素；嵌套的只保留最内层，避免同一个 li 处理两遍 */
function selectedBlocks(editor: HTMLElement): HTMLElement[] {
  const selection = window.getSelection()
  if (!selection || selection.rangeCount === 0) return []
  const range = selection.getRangeAt(0)
  const blocks = Array.from(editor.querySelectorAll<HTMLElement>(PAINTER_BLOCKS))
    .filter((element) => range.intersectsNode(element))
  return blocks.filter((block) => !blocks.some((other) => other !== block && block.contains(other)))
}

/** 待办不能靠 execCommand 生成，按块直接改 DOM；返回改完之后承载内容的 li */
function setTaskBlock(block: HTMLElement, asTask: boolean): HTMLElement | null {
  const item = block.closest('li')
  if (asTask) {
    if (item) {
      const list = item.parentElement
      if (list && list.tagName !== 'UL') {
        // 数字符号与待办互斥：这一项挪进任务列表，序列化出来才是 - [ ]
        const taskList = document.createElement('ul')
        taskList.className = 'task-list'
        list.after(taskList)
        taskList.appendChild(item)
        if (!list.children.length) list.remove()
      } else {
        list?.classList.add('task-list')
      }
      if (!item.querySelector('.task-box')) {
        item.insertAdjacentHTML('afterbegin', `${taskBoxHtml(false)} `)
      }
      return item
    }
    const list = document.createElement('ul')
    list.className = 'task-list'
    const created = document.createElement('li')
    created.className = 'task'
    created.innerHTML = `${taskBoxHtml(false)} `
    while (block.firstChild) created.appendChild(block.firstChild)
    list.appendChild(created)
    block.replaceWith(list)
    return created
  }

  if (!item) return null
  item.querySelector('.task-box')?.remove()
  const list = item.parentElement
  if (list) {
    const wasTaskList = list.classList.contains('task-list')
    list.classList.remove('task-list')
    // 只剩这一项的任务列表还原成段落，取消才算真正「反着来」
    if (wasTaskList && list.tagName === 'UL' && list.children.length === 1) {
      const paragraph = document.createElement('p')
      while (item.firstChild) paragraph.appendChild(item.firstChild)
      list.replaceWith(paragraph)
      return paragraph
    }
  }
  return item
}

function applyPainter(): void {
  const style = painter.value
  const editor = richEditorRef.value
  const selection = window.getSelection()
  if (!style || !editor || !selection || !selection.anchorNode) return
  if (!editor.contains(selection.anchorNode)) return

  let collapsedBlock: HTMLElement | null = null
  if (selection.isCollapsed) {
    const element = elementAtSelection(editor)
    const block = element?.closest<HTMLElement>(PAINTER_BLOCKS) ?? element
    if (!block || block === editor) return
    collapsedBlock = block
    const range = document.createRange()
    range.selectNodeContents(block)
    selection.removeAllRanges()
    selection.addRange(range)
  }

  // 连续模式保留样式，单击模式用完即退出
  if (!style.sticky) painter.value = null

  // 行内：源有目标没有就补上，源没有目标有就去掉
  for (const command of ['bold', 'italic', 'underline', 'strikeThrough']) {
    if (style.commands.includes(command) !== document.queryCommandState(command)) {
      document.execCommand(command)
    }
  }
  document.execCommand('foreColor', false, style.color)
  document.execCommand('hiliteColor', false,
    isTransparentColor(style.highlight) ? 'transparent' : style.highlight)

  const targetElement = elementAtSelection(editor)
  const targetList = targetElement ? listTypeOf(targetElement) : null
  if (style.listType === 'task' || targetList === 'task') {
    for (const block of selectedBlocks(editor)) setTaskBlock(block, style.listType === 'task')
  } else if (targetList !== style.listType) {
    if (targetList) document.execCommand(targetList === 'ul' ? 'insertUnorderedList' : 'insertOrderedList')
    if (style.listType === 'ul') document.execCommand('insertUnorderedList')
    else if (style.listType === 'ol') document.execCommand('insertOrderedList')
  }

  const alignCommand = ALIGN_COMMANDS[style.textAlign]
  if (alignCommand) document.execCommand(alignCommand)

  if (collapsedBlock) {
    const range = document.createRange()
    range.selectNodeContents(collapsedBlock)
    range.collapse(false)
    selection.removeAllRanges()
    selection.addRange(range)
  }

  syncRichEditor()
  refreshFormatState()
}

function onRichMouseUp(): void {
  if (painter.value) {
    applyPainter()
    return
  }
  if (!draggingCells.value) return
  draggingCells.value = false
  cellAnchor.value = null
  const range = cellRange.value
  if (!range) return
  // 只在一个格子里松开就当成普通的文字选择
  if (range.top === range.bottom && range.left === range.right) {
    resetCellSelection()
    return
  }
  paintCellRange()
}

function onRichBlur(): void {
  closeLinkQuery()
  // 焦点离开正文说明用户不打算继续刷格式了。格式刷按钮带了 mousedown.prevent，
  // 点它不会触发 blur，所以这里不会把刚取好的样式清掉。
  painter.value = null
  maybeExitCodeEdit()
  // 编辑时不动 DOM（会把光标弄丢），离开时补一次高亮，颜色回来
  highlightCode(richEditorRef.value)
  refreshCodeBars()
}

/** 清除格式：removeFormat 不管背景色，也不清列表与待办，逐个补上 */
function clearFormatting(): void {
  if (props.viewMode !== 'writing') {
    switchToWriting()
    nextTick(clearFormatting)
    return
  }
  const editor = richEditorRef.value
  if (!editor) return
  editor.focus()

  document.execCommand('removeFormat')
  document.execCommand('foreColor', false, DEFAULT_TEXT_COLOR)
  document.execCommand('hiliteColor', false, 'transparent')

  const selection = window.getSelection()
  const blocks = selection && !selection.isCollapsed ? selectedBlocks(editor) : []
  if (!blocks.length) {
    const current = elementAtSelection(editor)?.closest<HTMLElement>(PAINTER_BLOCKS)
    if (current) blocks.push(current)
  }
  for (const block of blocks) {
    if (block.closest('ul.task-list')) setTaskBlock(block, false)
  }

  // 去掉待办之后如果还剩一个普通列表，把列表也清掉
  const list = elementAtSelection(editor)?.closest('li')?.parentElement
  if (list && !list.classList.contains('task-list')) {
    if (list.tagName === 'UL') document.execCommand('insertUnorderedList')
    else if (list.tagName === 'OL') document.execCommand('insertOrderedList')
  }

  mergeAdjacentTaskLists(editor)
  syncRichEditor()
  refreshFormatState()
}

// 进入写作模式：DOM 更新完再把 Markdown 渲染进富文本编辑器
watch(() => props.viewMode, (mode) => {
  if (mode === 'writing') {
    loadRichEditor()
  } else {
    painter.value = null
    formatState.value = { commands: {}, block: 'p', color: DEFAULT_TEXT_COLOR, highlight: 'transparent' }
    codeBars.value = []
    nextTick(() => highlightCode(readingRef.value))
  }
}, { flush: 'post' })

// 阅读模式下正文更新后要重新上色
watch(() => props.content, () => {
  if (props.viewMode === 'reading') nextTick(() => highlightCode(readingRef.value))
})

// 离开写作模式：先把富文本内容写回 Markdown（此刻旧的 contenteditable 还在）
watch(() => props.viewMode, (_mode, previousMode) => {
  if (previousMode === 'writing') syncRichEditor()
})

// 切换笔记：重新载入正文并把焦点放回编辑器
watch(() => props.noteId, () => {
  painter.value = null
  nextTick(() => {
    loadRichEditor()
    focusEditor()
  })
})

onMounted(() => {
  nextTick(loadRichEditor)
  document.addEventListener('selectionchange', refreshFormatState)
  window.addEventListener('resize', refreshCodeBars)
})

onBeforeUnmount(() => {
  document.removeEventListener('selectionchange', refreshFormatState)
  window.removeEventListener('resize', refreshCodeBars)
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
.rich-editor { min-height: 620px; margin-top: 30px; outline: none; color: #3f3f46; font-size: 16px; line-height: 1.9; word-break: break-word; }
.rich-editor:empty::before { content: attr(data-placeholder); color: #c4c4c8; pointer-events: none; }
.rich-editor :deep(h1), .rich-editor :deep(h2), .rich-editor :deep(h3) { color: #1f2933; font-weight: 700; }.rich-editor :deep(h1) { margin: 30px 0 14px; font-size: 28px; }.rich-editor :deep(h2) { margin: 27px 0 12px; font-size: 22px; }.rich-editor :deep(h3) { margin: 22px 0 10px; font-size: 18px; }
.rich-editor :deep(p) { margin: 0 0 15px; }.rich-editor :deep(ul), .rich-editor :deep(ol) { margin: 0 0 17px 24px; }.rich-editor :deep(ul) { list-style: disc outside; }.rich-editor :deep(ol) { list-style: decimal outside; }.rich-editor :deep(ul) :deep(ul) { list-style: circle outside; }.rich-editor :deep(li) { display: list-item; padding-left: 4px; }
.rich-editor :deep(.task-list) { list-style: none; margin-left: 2px; padding-left: 0; }
.rich-editor :deep(.task-list) :deep(li) { padding-left: 0; }
.rich-editor :deep(.task-box) { margin-right: 6px; color: #8a8a8e; font-size: 15px; cursor: pointer; }
.rich-editor :deep(.task-box[data-checked="true"]) { color: #2f8c6b; }.rich-editor :deep(blockquote) { min-height: 1.9em; margin: 18px 0; border-left: 3px solid #8fc9b0; padding-left: 14px; color: #6b7280; }
.rich-editor :deep(hr) { height: 0; margin: 22px 0; border: 0; border-top: 2px solid #dcdcdc; }.rich-editor :deep(pre) { max-width: 100%; overflow-x: auto; margin: 16px 0; border-radius: 6px; background: #f4f5f4; padding: 14px; font-family: Consolas, "Cascadia Code", monospace; font-size: 13px; line-height: 1.6; white-space: pre; }
/* 相邻代码块贴合：仍是两个块，只是没有缝 */
.rich-editor :deep(pre:has(+ pre)) { margin-bottom: 0; padding-bottom: 6px; border-bottom-left-radius: 0; border-bottom-right-radius: 0; }
.rich-editor :deep(pre + pre) { margin-top: 0; padding-top: 6px; border-top-left-radius: 0; border-top-right-radius: 0; }
.rich-editor :deep(code) { border-radius: 4px; background: #f1f1ef; padding: 2px 5px; font-family: Consolas, monospace; font-size: 13px; }.rich-editor :deep(.wikilink-chip) { display: inline-flex; align-items: center; border-radius: 4px; background: #e8f5ee; padding: 1px 5px; color: #267653; font-size: .92em; }
.rich-editor :deep(table) { display: block; max-width: 100%; overflow-x: auto; margin: 16px 0; border-collapse: collapse; }
.rich-editor :deep(th), .rich-editor :deep(td) { min-width: 120px; height: 40px; border: 1px solid #e4e4e7; padding: 7px 10px; text-align: left; vertical-align: top; }
.rich-editor :deep(th) { background: #f7f7f5; font-weight: 600; }
.rich-editor :deep(img) { max-width: 100%; border-radius: 6px; }
.link-suggest { position: fixed; z-index: 320; width: 292px; max-height: 280px; overflow-y: auto; border: 1px solid #e4e4e7; border-radius: 10px; background: #fff; padding: 5px; box-shadow: 0 16px 40px rgba(24, 24, 27, .18); }.link-suggest-item { display: flex; width: 100%; flex-direction: column; align-items: flex-start; gap: 2px; border-radius: 6px; padding: 7px 9px; text-align: left; color: #3f3f46; }
.link-suggest-item-active, .link-suggest-item:hover { background: #eef7f2; color: #1f7253; }
.link-suggest-title { width: 100%; overflow: hidden; font-size: 13px; text-overflow: ellipsis; white-space: nowrap; }
.link-suggest-item small { width: 100%; overflow: hidden; color: #a1a1aa; font-size: 11px; text-overflow: ellipsis; white-space: nowrap; }
.link-suggest-empty { padding: 10px; color: #a1a1aa; font-size: 12px; text-align: center; }
.code-copy-btn { position: fixed; z-index: 40; display: inline-flex; height: 28px; width: 28px; align-items: center; justify-content: center; border-radius: 6px; color: #71717a; }
.code-copy-btn:hover { background: rgba(0, 0, 0, .06); color: #27272a; }
.code-copy-btn-label { width: auto; min-width: 28px; padding: 0 8px; font-size: 11px; font-weight: 600; letter-spacing: .02em; }
.table-add-btn { position: fixed; z-index: 40; display: inline-flex; height: 24px; width: 24px; align-items: center; justify-content: center; border: 1px solid #e4e4e7; border-radius: 6px; background: #ffffff; color: #71717a; font-size: 16px; line-height: 1; box-shadow: 0 2px 6px rgba(24, 24, 27, .08); }
.table-add-btn:hover { border-color: #b9dfcd; color: #247456; }
.cell-toolbar { position: fixed; z-index: 40; display: flex; gap: 2px; border: 1px solid #e4e4e7; border-radius: 8px; background: #ffffff; padding: 4px; box-shadow: 0 8px 22px rgba(24, 24, 27, .12); }
.cell-toolbar button { border-radius: 6px; padding: 6px 10px; font-size: 12px; color: #3f3f46; }
.cell-toolbar button:hover { background: #f3f3f1; }
.rich-editor :deep(.cell-selected) { background: #f1ecfe; box-shadow: inset 0 0 0 1px #b8a6f0; }
.source-editor { display: block; width: 100%; min-height: 620px; margin-top: 30px; resize: none; border: 1px solid #e7e7e7; border-radius: 6px; background: #fafafa; padding: 16px; outline: none; color: #3f3f46; font-family: Consolas, "Cascadia Code", monospace; font-size: 14px; line-height: 1.75; }
.reading-content { margin-top: 30px; color: #3f3f46; font-size: 16px; line-height: 1.9; }
.reading-content :deep(h1) { margin: 28px 0 12px; font-size: 27px; color: #18181b; }
.reading-content :deep(h2) { margin: 24px 0 10px; font-size: 21px; color: #27272a; }
.reading-content :deep(h3) { margin: 20px 0 8px; font-size: 17px; color: #3f3f46; }
.reading-content :deep(p) { margin: 0 0 14px; }
.reading-content :deep(ul) { list-style: disc outside; margin: 0 0 14px 22px; }
.reading-content :deep(ol) { list-style: decimal outside; margin: 0 0 14px 22px; }
.reading-content :deep(ul) :deep(ul) { list-style: circle outside; }
.reading-content :deep(li) { display: list-item; }
.reading-content :deep(.task-list) { list-style: none; margin-left: 0; padding-left: 0; }
.reading-content :deep(.task-box) { margin-right: 6px; color: #8a8a8e; font-size: 15px; }
.reading-content :deep(.task-box[data-checked="true"]) { color: #2f8c6b; }
.reading-content :deep(blockquote) { margin: 14px 0; border-left: 3px solid #94cdb5; padding-left: 14px; color: #71717a; }
.reading-content :deep(hr) { height: 0; margin: 22px 0; border: 0; border-top: 2px solid #dcdcdc; }
.reading-content :deep(code) { border-radius: 4px; background: #f1f1ef; padding: 2px 5px; font-family: Consolas, monospace; font-size: 13px; }
.reading-content :deep(table) { display: block; max-width: 100%; overflow-x: auto; margin: 16px 0; border-collapse: collapse; }
.reading-content :deep(pre) { max-width: 100%; overflow-x: auto; }
.reading-content :deep(th), .reading-content :deep(td) { min-width: 120px; height: 40px; border: 1px solid #e4e4e7; padding: 7px 10px; text-align: left; vertical-align: top; }
.reading-content :deep(th) { background: #f7f7f5; font-weight: 600; }
.reading-content :deep(img) { max-width: 100%; border-radius: 6px; }
@media (max-width: 1180px) { .editor-page { padding-left: 32px; padding-right: 32px; } }
</style>
