<template>
  <div v-if="message.role === 'user'" class="flex items-center gap-3">
    <input
      v-if="selectable"
      type="checkbox"
      class="message-checkbox"
      :checked="selected"
      @change="emit('toggle-select')"
    />
    <div class="flex flex-1 justify-end">
      <div class="max-w-[78%] rounded-2xl bg-[#e8f4ee] px-4 py-3 text-sm leading-7 text-zinc-800">
        <span class="whitespace-pre-wrap">{{ message.content }}</span>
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

      <!-- 流式过程中按纯文本显示，避免半个 Markdown 结构反复重排 -->
      <div v-if="message.streaming" class="whitespace-pre-wrap">
        {{ message.content }}<span class="animate-pulse">▍</span>
      </div>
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

        <button class="action-button" title="重新生成" :disabled="!canRetry" @click="emit('retry')">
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
import { computed, onBeforeUnmount, ref } from 'vue'
import {
  Check, ChevronLeft, ChevronRight, Copy, MoreHorizontal, NotebookPen, RefreshCw, Share2, ThumbsDown,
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
 * 助手回答按 Markdown 渲染，并在下方提供复制、重新生成、记笔记、朗读、更多等操作。
 */
const props = withDefaults(defineProps<{
  message: ChatMessage
  /** 是否为最新一条回答：工具栏常驻，其余消息悬停才显示 */
  latest?: boolean
  /** 是否处于多选删除模式 */
  selectable?: boolean
  selected?: boolean
  /** 侧边栏暂无多选删除，隐藏这一项 */
  deletable?: boolean
}>(), {
  latest: false,
  selectable: false,
  selected: false,
  deletable: true,
})

const emit = defineEmits<{
  retry: []
  'switch-version': [delta: number]
  'toggle-select': []
  'enter-selection': []
}>()

const showReasoning = ref(false)
const noteDialogOpen = ref(false)
const feedbackOpen = ref(false)
const speaking = ref(false)
const copied = ref(false)
let copiedTimer: number | null = null

const renderedContent = computed(() => renderMarkdown(props.message.content))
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
// 本地流式消息没有服务端 id，必须先等刷新出真实 id 才能重试
const canRetry = computed(() => typeof props.message.id === 'number')

const copyMenuRef = ref<HTMLElement | null>(null)
const { isOpen: showCopyMenu, toggle: toggleCopyMenu, close: closeCopyMenu } = useDropdown(copyMenuRef)
const moreMenuRef = ref<HTMLElement | null>(null)
const { isOpen: showMoreMenu, toggle: toggleMoreMenu, close: closeMoreMenu } = useDropdown(moreMenuRef)
const toast = useToast()

async function copy(mode: 'markdown' | 'text'): Promise<void> {
  const text = mode === 'markdown' ? props.message.content : plainText.value
  try {
    await navigator.clipboard.writeText(text)
    copied.value = true
    if (copiedTimer !== null) window.clearTimeout(copiedTimer)
    copiedTimer = window.setTimeout(() => {
      copied.value = false
    }, 1500)
    toast.success(mode === 'markdown' ? '已复制 Markdown' : '已复制纯文本')
  } catch (error) {
    console.error('复制失败', error)
    toast.error('复制失败，请手动选择文本')
  }
  closeCopyMenu()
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
.chat-markdown :deep(li) { margin: 2px 0; }
.chat-markdown :deep(code) { border-radius: 4px; background: #f2f2f1; padding: 1px 4px; font-family: Consolas, "Cascadia Code", monospace; font-size: 0.9em; }
.chat-markdown :deep(pre) { overflow-x: auto; margin: 0 0 12px; border-radius: 8px; background: #f6f6f5; padding: 12px 14px; }
.chat-markdown :deep(pre code) { background: transparent; padding: 0; font-size: 13px; line-height: 1.6; }
.chat-markdown :deep(blockquote) { margin: 0 0 10px; border-left: 3px solid #d4d4d8; padding-left: 12px; color: #71717a; }
.chat-markdown :deep(a) { color: #2f8c6b; text-decoration: underline; }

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
