<template>
  <div v-if="message.role === 'user'" class="group flex items-center gap-3">
    <input
      v-if="selectable"
      type="checkbox"
      class="message-checkbox"
      :checked="selected"
      @change="emit('toggle-select')"
    />

    <div v-if="editing" class="flex flex-1 flex-col items-end gap-2">
      <textarea
        ref="editRef"
        v-model="editText"
        rows="2"
        class="edit-box"
        placeholder="修改这条提问"
        @keydown="onEditKeydown"
      />
      <div class="flex items-center gap-2">
        <button class="edit-text-button" @click="cancelEdit">取消</button>
        <button class="edit-text-button primary" :disabled="!canSubmitEdit" @click="submitEdit">发送</button>
      </div>
    </div>

    <div v-else class="flex min-w-0 flex-1 flex-col items-end">
      <div class="max-w-[78%] rounded-2xl bg-[#e8f4ee] px-4 py-3 text-sm leading-7 text-zinc-800">
        <span class="whitespace-pre-wrap">{{ message.content }}</span>
      </div>
      <div
        v-if="message.content"
        class="message-actions justify-end"
        :class="latest ? '' : 'opacity-0 transition-opacity group-hover:opacity-100'"
      >
        <div v-if="questionVersionTotal > 1" class="version-nav">
          <button :disabled="questionVersionIndex <= 0" title="上一个提问版本"
                  @click="emit('switch-question-version', -1)">
            <ChevronLeft class="h-4 w-4" />
          </button>
          <span>{{ questionVersionIndex + 1 }}/{{ questionVersionTotal }}</span>
          <button :disabled="questionVersionIndex >= questionVersionTotal - 1" title="下一个提问版本"
                  @click="emit('switch-question-version', 1)">
            <ChevronRight class="h-4 w-4" />
          </button>
        </div>

        <button class="action-button" title="复制" @click="copyUserMessage">
          <Check v-if="copied" class="h-4 w-4 text-[#2f8c6b]" />
          <Copy v-else class="h-4 w-4" />
        </button>
        <button class="action-button" title="编辑" :disabled="busy || contextFull || !isPersisted" @click="startEdit">
          <Pencil class="h-4 w-4" />
        </button>
      </div>
    </div>
  </div>

  <div v-else class="group flex items-start gap-3">
    <input
      v-if="selectable"
      type="checkbox"
      class="message-checkbox"
      :checked="selected"
      @change="emit('toggle-select')"
    />

    <div class="min-w-0 flex-1 text-sm leading-7 text-zinc-700">
      <button
        v-if="message.reasoningContent"
        class="mb-1 flex w-fit items-center gap-1 rounded px-1 py-0.5 text-xs text-zinc-400 transition-colors hover:text-zinc-600"
        @click="showReasoning = !showReasoning"
      >
        <ChevronRight class="h-3.5 w-3.5 transition-transform" :class="showReasoning ? 'rotate-90' : ''" />
        {{ reasoningLabel }}
      </button>

      <div
        v-if="showReasoning && message.reasoningContent"
        class="mb-3 whitespace-pre-wrap border-l-2 border-zinc-200 pl-3 text-[13px] leading-6 text-zinc-400"
      >
        {{ message.reasoningContent }}
      </div>

      <!-- 还没吐出正文时用三点等待；有正文后按节流后的快照渲染 Markdown -->
      <div v-if="message.streaming && !message.content" class="typing-dots">
        <span></span><span></span><span></span>
      </div>
      <div v-else-if="message.streaming" class="chat-markdown" v-html="renderedStreaming" />
      <div v-else class="chat-markdown" v-html="renderedContent" />

      <p v-if="message.error" class="mt-1 text-xs text-red-500">{{ message.error }}</p>

      <!-- 最新一条常驻；其余悬停才显示，但始终占位，避免切换时页面高度跳动 -->
      <div
        v-if="!message.streaming && message.content"
        class="message-actions"
        :class="latest ? '' : 'opacity-0 transition-opacity group-hover:opacity-100'"
      >
        <div v-if="versionTotal > 1" class="version-nav">
          <button :disabled="versionIndex <= 0" title="上一个回答" @click="emit('switch-version', -1)">
            <ChevronLeft class="h-4 w-4" />
          </button>
          <span>{{ versionIndex + 1 }}/{{ versionTotal }}</span>
          <button :disabled="versionIndex >= versionTotal - 1" title="下一个回答" @click="emit('switch-version', 1)">
            <ChevronRight class="h-4 w-4" />
          </button>
        </div>

        <div ref="copyMenuRef" class="relative">
          <button class="action-button" title="复制" @click="toggleCopyMenu">
            <Check v-if="copied" class="h-4 w-4 text-[#2f8c6b]" />
            <Copy v-else class="h-4 w-4" />
          </button>
          <div v-if="showCopyMenu" class="copy-menu">
            <button @click="copy('markdown')">复制 Markdown</button>
            <button @click="copy('text')">复制纯文本</button>
          </div>
        </div>

        <button class="action-button" title="重新生成" :disabled="!canRetry || contextFull" @click="emit('retry')">
          <RefreshCw class="h-4 w-4" />
        </button>

        <button class="action-button" title="记笔记" @click="noteDialogOpen = true">
          <NotebookPen class="h-4 w-4" />
        </button>

        <button class="action-button" :title="speaking ? '停止朗读' : '朗读'" @click="toggleSpeak">
          <VolumeX v-if="speaking" class="h-4 w-4" />
          <Volume2 v-else class="h-4 w-4" />
        </button>

        <button class="action-button" title="转发（暂未开放）" disabled>
          <Share2 class="h-4 w-4" />
        </button>

        <div ref="moreMenuRef" class="relative">
          <button class="action-button" title="更多" @click="toggleMoreMenu">
            <MoreHorizontal class="h-4 w-4" />
          </button>
          <div v-if="showMoreMenu" class="more-menu">
            <button v-if="deletable" @click="requestDelete">
              <Trash2 class="h-4 w-4" />删除
            </button>
            <button @click="openFeedback">
              <ThumbsDown class="h-4 w-4" />反馈
            </button>
          </div>
        </div>
      </div>

      <div v-if="contextHint" class="context-hint" :class="contextHint === 'full' ? 'context-hint-full' : ''">
        <span>
          {{ contextHint === 'full'
            ? '当前对话已接近模型上下文上限，无法继续提问。'
            : '当前对话已使用大部分上下文，继续追问可能丢失较早的内容。' }}
        </span>
        <template v-if="contextHint === 'full'">
          <button class="context-hint-action" @click="emit('trim-context')">清理较早对话</button>
          <button class="context-hint-action" @click="emit('new-chat')">开启新对话</button>
        </template>
      </div>
    </div>

    <MessageNoteDialog v-if="noteDialogOpen" :content="message.content" @close="noteDialogOpen = false" />
    <FeedbackDialog
      v-if="feedbackOpen"
      target-type="ai_message"
      :target-id="typeof message.id === 'number' ? message.id : undefined"
      @close="feedbackOpen = false"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import {
  Check, ChevronLeft, ChevronRight, Copy, MoreHorizontal, NotebookPen, Pencil, RefreshCw, Share2, ThumbsDown,
  Trash2, Volume2, VolumeX,
} from 'lucide-vue-next'
import FeedbackDialog from '@/components/common/FeedbackDialog.vue'
import { useToast } from '@/composables/useToast'
import { useDropdown } from '@/composables/useDropdown'
import { renderMarkdown } from '@/utils/markdown'
import type { ChatMessage } from '@/types/ai'
import MessageNoteDialog from './MessageNoteDialog.vue'

/**
 * 单条消息。用户消息是气泡，助手消息直接排在页面背景上（不套边框与底色）；
 * 两者都有操作栏：用户消息可复制，助手消息另有重新生成、记笔记、朗读等。
 */
const props = withDefaults(defineProps<{
  message: ChatMessage
  /** 是否属于最新一轮：工具栏常驻，其余消息悬停才显示 */
  latest?: boolean
  /** 是否处于多选删除模式 */
  selectable?: boolean
  selected?: boolean
  /** 侧边栏暂无多选删除，隐藏这一项 */
  deletable?: boolean
  /** 正在生成回答：此时不允许编辑提问 */
  busy?: boolean
  /** 上下文用量提示；只挂在最新一条回答上 */
  contextHint?: 'warn' | 'full' | null
  /** 上下文已满：重新生成与编辑提问都会再吃一次上下文，一并禁用 */
  contextFull?: boolean
}>(), {
  latest: false,
  selectable: false,
  selected: false,
  deletable: true,
  busy: false,
  contextHint: null,
  contextFull: false,
})

const emit = defineEmits<{
  retry: []
  'switch-version': [delta: number]
  'switch-question-version': [delta: number]
  'edit-question': [content: string]
  'toggle-select': []
  'enter-selection': []
  'new-chat': []
  'trim-context': []
}>()

const showReasoning = ref(false)
const noteDialogOpen = ref(false)
const feedbackOpen = ref(false)
const speaking = ref(false)
const copied = ref(false)
let copiedTimer: number | null = null

const renderedContent = computed(() => renderMarkdown(props.message.content))

/** 流式渲染间隔。每个分片都重新解析整段 Markdown 会让长回答明显卡顿 */
const STREAM_RENDER_INTERVAL = 80
const streamedContent = ref(props.message.content)
let streamTimer: number | null = null

watch(
  () => [props.message.streaming, props.message.content] as const,
  ([streaming, content]) => {
    if (!streaming) {
      streamedContent.value = content
      if (streamTimer !== null) {
        window.clearTimeout(streamTimer)
        streamTimer = null
      }
      return
    }
    if (streamTimer !== null) return
    streamTimer = window.setTimeout(() => {
      streamTimer = null
      streamedContent.value = props.message.content
    }, STREAM_RENDER_INTERVAL)
  },
)

/** 光标不跟在正文后面：正文自己会流，多一个粗竖线反而显脏 */
const renderedStreaming = computed(() => renderMarkdown(streamedContent.value || props.message.content))
const plainText = computed(() => {
  const container = document.createElement('div')
  container.innerHTML = renderedContent.value
  return (container.textContent ?? '').replace(/\n{3,}/g, '\n\n').trim()
})

const reasoningLabel = computed(() => {
  if (props.message.streaming) return '思考中…'
  const elapsed = props.message.metadata?.elapsedMs
  if (typeof elapsed === 'number' && elapsed >= 0) {
    return `已思考（用时 ${formatDuration(elapsed)}）`
  }
  return '已思考'
})

function formatDuration(ms: number): string {
  const totalSeconds = Math.max(1, Math.round(ms / 1000))
  if (totalSeconds < 60) return `${totalSeconds}秒`
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  return seconds === 0 ? `${minutes}分` : `${minutes}分${seconds}秒`
}

const versionIndex = computed(() => props.message.versionIndex ?? 0)
const versionTotal = computed(() => props.message.versionTotal ?? 1)
const questionVersionIndex = computed(() => props.message.questionVersionIndex ?? 0)
const questionVersionTotal = computed(() => props.message.questionVersionTotal ?? 1)
// 本地流式消息没有服务端 id，必须先等刷新出真实 id 才能重试或编辑
const isPersisted = computed(() => typeof props.message.id === 'number')
const canRetry = computed(() => isPersisted.value)

const editing = ref(false)
const editText = ref('')
const editRef = ref<HTMLTextAreaElement | null>(null)
const canSubmitEdit = computed(() => {
  const text = editText.value.trim()
  return text.length > 0 && text !== props.message.content.trim()
})

function startEdit(): void {
  if (props.busy || !isPersisted.value) return
  editText.value = props.message.content
  editing.value = true
  void nextTick(() => {
    const element = editRef.value
    if (!element) return
    element.focus()
    element.setSelectionRange(element.value.length, element.value.length)
  })
}

function cancelEdit(): void {
  editing.value = false
  editText.value = ''
}

function submitEdit(): void {
  if (!canSubmitEdit.value) return
  const text = editText.value.trim()
  cancelEdit()
  emit('edit-question', text)
}

function onEditKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape') {
    event.preventDefault()
    cancelEdit()
    return
  }
  // 中文输入法选词时的回车不算提交
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
    event.preventDefault()
    submitEdit()
  }
}

const copyMenuRef = ref<HTMLElement | null>(null)
const { isOpen: showCopyMenu, toggle: toggleCopyMenu, close: closeCopyMenu } = useDropdown(copyMenuRef)
const moreMenuRef = ref<HTMLElement | null>(null)
const { isOpen: showMoreMenu, toggle: toggleMoreMenu, close: closeMoreMenu } = useDropdown(moreMenuRef)
const toast = useToast()

function flashCopied(): void {
  copied.value = true
  if (copiedTimer !== null) window.clearTimeout(copiedTimer)
  copiedTimer = window.setTimeout(() => {
    copied.value = false
  }, 1500)
}

async function writeClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch (error) {
    console.error('复制失败', error)
    return false
  }
}

async function copy(mode: 'markdown' | 'text'): Promise<void> {
  const text = mode === 'markdown' ? props.message.content : plainText.value
  closeCopyMenu()
  if (!(await writeClipboard(text))) {
    toast.error('复制失败，请手动选择文本')
    return
  }
  flashCopied()
  toast.success(mode === 'markdown' ? '已复制 Markdown' : '已复制纯文本')
}

/** 用户提问是纯文本输入，没有 Markdown 与纯文本之分 */
async function copyUserMessage(): Promise<void> {
  if (!(await writeClipboard(props.message.content))) {
    toast.error('复制失败，请手动选择文本')
    return
  }
  flashCopied()
  toast.success('已复制')
}

function toggleSpeak(): void {
  if (speaking.value) {
    window.speechSynthesis.cancel()
    speaking.value = false
    return
  }
  if (!plainText.value) return
  const utterance = new SpeechSynthesisUtterance(plainText.value)
  utterance.lang = 'zh-CN'
  utterance.onend = () => {
    speaking.value = false
  }
  window.speechSynthesis.speak(utterance)
  speaking.value = true
}

function requestDelete(): void {
  closeMoreMenu()
  emit('enter-selection')
}

function openFeedback(): void {
  closeMoreMenu()
  feedbackOpen.value = true
}

onBeforeUnmount(() => {
  if (copiedTimer !== null) window.clearTimeout(copiedTimer)
  if (streamTimer !== null) window.clearTimeout(streamTimer)
  if (speaking.value) window.speechSynthesis.cancel()
})
</script>

<style scoped>
.message-checkbox {
  height: 16px;
  width: 16px;
  flex: 0 0 auto;
  accent-color: #2f8c6b;
  cursor: pointer;
}

.chat-markdown :deep(p) { margin: 0 0 10px; }
.chat-markdown :deep(p:last-child) { margin-bottom: 0; }
.chat-markdown :deep(h1), .chat-markdown :deep(h2), .chat-markdown :deep(h3) { margin: 18px 0 8px; font-size: 1.08em; font-weight: 700; color: #27272a; }
.chat-markdown :deep(ul), .chat-markdown :deep(ol) { margin: 0 0 10px; padding-left: 22px; }
.chat-markdown :deep(ul) { list-style: disc outside; }
.chat-markdown :deep(ol) { list-style: decimal outside; }
.chat-markdown :deep(li) { display: list-item; margin: 2px 0; }
.chat-markdown :deep(code) { border-radius: 4px; background: #f2f2f1; padding: 1px 4px; font-family: Consolas, "Cascadia Code", monospace; font-size: 0.9em; }
.chat-markdown :deep(pre) { overflow-x: auto; margin: 0 0 12px; border-radius: 8px; background: #f6f6f5; padding: 12px 14px; }
.chat-markdown :deep(pre code) { background: transparent; padding: 0; font-size: 13px; line-height: 1.6; }
.chat-markdown :deep(blockquote) { margin: 0 0 10px; border-left: 3px solid #d4d4d8; padding-left: 12px; color: #71717a; }
.chat-markdown :deep(a) { color: #2f8c6b; text-decoration: underline; }

.typing-dots {
  display: inline-flex;
  gap: 4px;
  padding: 8px 0;
}

.typing-dots span {
  width: 5px;
  height: 5px;
  border-radius: 999px;
  background: #b4b4b8;
  animation: typing-blink 1.2s ease-in-out infinite;
}

.typing-dots span:nth-child(2) { animation-delay: 0.2s; }
.typing-dots span:nth-child(3) { animation-delay: 0.4s; }

@keyframes typing-blink {
  0%, 80%, 100% { opacity: 0.25; }
  40% { opacity: 1; }
}

.message-actions {
  display: flex;
  align-items: center;
  gap: 2px;
  margin-top: 6px;
  color: #a1a1aa;
}

.action-button {
  display: inline-flex;
  height: 28px;
  width: 28px;
  align-items: center;
  justify-content: center;
  border-radius: 6px;
  transition: background-color 0.16s ease, color 0.16s ease;
}

.action-button:hover:not(:disabled) {
  background: #f2f2f2;
  color: #52525b;
}

.action-button:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

.edit-box {
  width: 100%;
  resize: none;
  border: 1px solid #b9dfcd;
  border-radius: 12px;
  background: #ffffff;
  padding: 10px 14px;
  font-size: 14px;
  line-height: 1.75;
  color: #27272a;
  outline: none;
}

.edit-box:focus {
  border-color: #2f8c6b;
  box-shadow: 0 0 0 3px rgba(47, 140, 107, 0.12);
}

.edit-text-button {
  border-radius: 999px;
  background: #f4f4f5;
  padding: 5px 14px;
  font-size: 13px;
  color: #52525b;
}

.edit-text-button:hover:not(:disabled) {
  background: #e9e9eb;
}

.edit-text-button.primary {
  background: #2f8c6b;
  color: #ffffff;
}

.edit-text-button.primary:hover:not(:disabled) {
  background: #27785c;
}

.edit-text-button:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.context-hint {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-top: 8px;
  border-radius: 8px;
  background: #fbf7e8;
  padding: 7px 12px;
  font-size: 12px;
  line-height: 1.6;
  color: #9a7b2f;
}

.context-hint-full {
  background: #fdf2f0;
  color: #b4573f;
}

.context-hint-action {
  border-radius: 6px;
  padding: 3px 9px;
  font-size: 12px;
  color: #3f3f46;
  background: rgba(255, 255, 255, 0.75);
  transition: background-color 0.16s ease;
}

.context-hint-action:hover {
  background: #ffffff;
}

.version-nav {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  margin-right: 4px;
  color: #71717a;
  font-size: 12px;
}

.version-nav button {
  display: inline-flex;
  height: 24px;
  width: 24px;
  align-items: center;
  justify-content: center;
  border-radius: 5px;
}

.version-nav button:hover:not(:disabled) {
  background: #f2f2f2;
}

.version-nav button:disabled {
  opacity: 0.35;
  cursor: not-allowed;
}

.copy-menu,
.more-menu {
  position: absolute;
  z-index: 30;
  bottom: calc(100% + 6px);
  left: 0;
  overflow: hidden;
  border: 1px solid #e7e7e7;
  border-radius: 8px;
  background: #ffffff;
  padding: 4px;
  box-shadow: 0 10px 26px rgba(24, 24, 27, 0.14);
}

.copy-menu {
  width: 150px;
}

.more-menu {
  width: 130px;
}

.copy-menu button,
.more-menu button {
  display: flex;
  width: 100%;
  align-items: center;
  gap: 8px;
  border-radius: 5px;
  padding: 7px 9px;
  text-align: left;
  font-size: 13px;
  color: #3f3f46;
}

.copy-menu button:hover,
.more-menu button:hover {
  background: #f4f4f5;
}
</style>
