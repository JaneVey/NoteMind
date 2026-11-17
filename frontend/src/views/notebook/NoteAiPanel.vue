<template>
  <aside
    v-show="visible"
    class="relative flex w-[320px] shrink-0 flex-col border-l border-zinc-200 bg-[#fbfbfa]"
    :style="{ width: `${width}px` }"
  >
    <div class="side-panel-resizer right-resizer" title="拖拽调整宽度" @mousedown.prevent="emit('resize-start', $event)" />
    <header class="relative flex h-11 shrink-0 items-center gap-1 border-b border-zinc-200 px-3">
      <button v-for="tab in rightTabs" :key="tab.key" class="side-tab" :class="rightTab === tab.key ? 'side-tab-active' : ''" :title="tab.label" @click="rightTab = tab.key">
        <component :is="tab.icon" class="h-[18px] w-[18px]" />
      </button>
      <button class="icon-button absolute right-3" title="收起上下文面板" @click="emit('update:visible', false)"><PanelRightClose class="h-[18px] w-[18px]" /></button>
    </header>

    <section v-if="rightTab === 'backlinks'" class="min-h-0 flex-1 overflow-y-auto p-4">
      <p class="mb-3 text-xs font-medium tracking-wide text-zinc-400">链接到 {{ noteTitle }} 的笔记</p>
      <div v-if="backlinkNotes.length" class="space-y-1">
        <button v-for="note in backlinkNotes" :key="note.id" class="link-note-row" @click="emit('select-note', note.id)"><FileText class="h-4 w-4" /><span class="truncate">{{ note.title }}</span><ChevronRight class="ml-auto h-4 w-4 text-zinc-300" /></button>
      </div>
      <div v-else class="empty-state">还没有笔记链接到当前笔记。</div>
    </section>

    <section v-else-if="rightTab === 'outgoing'" class="min-h-0 flex-1 overflow-y-auto p-4">
      <p class="mb-3 text-xs font-medium tracking-wide text-zinc-400">当前笔记关联的笔记</p>
      <div v-if="outgoingNotes.length" class="space-y-1">
        <button v-for="note in outgoingNotes" :key="note.id" class="link-note-row" @click="emit('select-note', note.id)"><FileText class="h-4 w-4" /><span class="truncate">{{ note.title }}</span><ChevronRight class="ml-auto h-4 w-4 text-zinc-300" /></button>
      </div>
      <div v-else class="empty-state">在正文中插入关联笔记后，会显示在这里。</div>
    </section>

    <section v-else class="flex min-h-0 flex-1 flex-col">
      <div class="ai-conversation-wrap">
        <div ref="aiConversationRef" class="ai-conversation-scroll">
          <div class="min-w-[340px] space-y-4 px-4 py-5">
            <div class="ai-context-chip">
              <FileText class="h-3.5 w-3.5" />当前笔记：{{ noteTitle }}
              <span v-if="selectionLength" class="ai-selection-hint">· 已选中 {{ selectionLength }} 字</span>
            </div>
            <MessageItem
              v-for="message in visibleMessages"
              :key="message.id"
              :message="message"
              :latest="message.id === latestAssistantId"
              :deletable="false"
              @retry="chat.retry(message)"
              @switch-version="(delta) => chat.switchVersion(message, delta)"
            />
            <div v-if="!visibleMessages.length" class="empty-state">
              可以基于当前笔记提问；选中正文后追问，会优先使用选中内容。
            </div>
          </div>
        </div>
      </div>

      <div class="ai-session-bar">
        <span class="ai-session-title">{{ activeConversationTitle }}</span>
        <div class="ml-auto flex items-center gap-1">
          <button class="icon-button" title="新对话" @click="startNewConversation"><MessageSquarePlus class="h-4 w-4" /></button>
          <div ref="conversationHistoryRef" class="relative">
            <button class="icon-button" title="对话历史" @click="toggleConversationHistory"><History class="h-4 w-4" /></button>
            <div v-if="showConversationHistory" class="conversation-history-menu">
              <p>对话历史</p>
              <button v-for="item in conversations" :key="item.id" @click="restoreConversation(item)">
                <MessageSquare class="h-4 w-4" />
                <span><strong>{{ item.title }}</strong><small>{{ formatRelativeTime(item.updatedAt) }}</small></span>
              </button>
              <p v-if="!conversations.length" class="px-4 py-2 text-xs text-zinc-400">暂无历史对话</p>
            </div>
          </div>
        </div>
      </div>

      <footer class="ai-compose">
        <textarea v-model="aiInput" rows="3" class="ai-input" placeholder="基于当前笔记提问..." @keydown="onKeydown" />
        <div class="ai-compose-tools">
          <span class="ai-compose-hint">{{ streaming ? '生成中…' : 'Enter 发送，Shift+Enter 换行' }}</span>
          <button
            class="send-button"
            :class="canSend ? 'send-button-active' : ''"
            :disabled="!canSend"
            title="发送"
            @click="sendAiMessage"
          >
            <CircleArrowUp class="h-4 w-4" />
          </button>
        </div>
      </footer>
    </section>
  </aside>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import {
  ArrowUpDown, ChevronRight, CircleArrowUp, FileText, History, Link, MessageSquare, MessageSquarePlus, PanelRightClose, Sparkles,
} from 'lucide-vue-next'
import { useDropdown } from '@/composables/useDropdown'
import { useChat } from '@/composables/useChat'
import { useAiStore } from '@/stores/aiStore'
import { formatRelativeTime } from '@/utils/format'
import type { Conversation } from '@/types/ai'
import type { Id } from '@/types/common'
import type { NoteRef } from '@/types/note'
import MessageItem from '../aichat/MessageItem.vue'

/**
 * 右侧上下文面板：反向链接 / 出链 / AI 助手三个 Tab。
 *
 * <p>反链与出链由页面容器算好后传入。AI 会话只在这里使用，
 * 但状态由 {@code useChat} 持有，不放进全局 store —— 与主页的对话互不影响。
 */
const props = defineProps<{
  visible: boolean
  width: number
  /** 当前笔记标题（AI 上下文提示 + 反链标题都用它） */
  noteTitle: string
  /** 当前笔记，作为每次提问的上下文 */
  noteId: Id | null
  /** 当前笔记本，作为会话的默认思路范围 */
  notebookId: Id | null
  backlinkNotes: NoteRef[]
  outgoingNotes: NoteRef[]
  /** 取编辑器当前选中的正文；null 表示选区已离开正文，空串表示没选中 */
  getSelection?: () => string | null
}>()

const emit = defineEmits<{
  'update:visible': [visible: boolean]
  'resize-start': [event: MouseEvent]
  'select-note': [noteId: Id]
}>()

const rightTab = ref<'backlinks' | 'outgoing' | 'ai'>('ai')

const rightTabs = [
  { key: 'backlinks', icon: Link, label: '反向链接' },
  { key: 'outgoing', icon: ArrowUpDown, label: '出链' },
  { key: 'ai', icon: Sparkles, label: 'AI 助手' },
] as const

const aiStore = useAiStore()
const chat = useChat({ onUpdate: scrollToBottom })
const { visibleMessages, streaming } = chat

const aiInput = ref('')
const aiConversationRef = ref<HTMLElement | null>(null)
/** 选中正文的快照：点进侧边栏输入框后浏览器会清掉编辑器选区，所以在变化时记下来 */
const selectedText = ref('')
const selectionLength = computed(() => selectedText.value.length)

// 对话历史下拉
const conversationHistoryRef = ref<HTMLElement | null>(null)
const { isOpen: showConversationHistory, toggle: toggleConversationHistory, close: closeConversationHistory } = useDropdown(conversationHistoryRef)

const conversations = computed(() => aiStore.conversations)
const latestAssistantId = computed<Id | null>(() => {
  for (let i = visibleMessages.value.length - 1; i >= 0; i -= 1) {
    const message = visibleMessages.value[i]
    if (message.role === 'assistant') return message.id ?? null
  }
  return null
})
const activeConversationTitle = computed(() => {
  const active = conversations.value.find((item) => item.id === aiStore.activeConversationId)
  return active?.title ?? '新对话'
})
const canSend = computed(() => aiInput.value.trim().length > 0 && !streaming.value)

onMounted(() => {
  void aiStore.load('NOTE')
  document.addEventListener('selectionchange', updateSelection)
})

onBeforeUnmount(() => {
  document.removeEventListener('selectionchange', updateSelection)
})

// 切换笔记后旧的选中内容不再属于当前上下文
watch(() => props.noteId, () => {
  selectedText.value = ''
})

function updateSelection(): void {
  const next = props.getSelection?.()
  if (next == null) {
    // 选区离开了正文（例如点进了侧边栏输入框），保留上一次的选中内容
    return
  }
  selectedText.value = next
}

function startNewConversation(): void {
  aiStore.activeConversationId = null
  chat.reset()
  aiInput.value = ''
  closeConversationHistory()
}

function restoreConversation(item: Conversation): void {
  aiStore.activeConversationId = item.id
  aiInput.value = ''
  closeConversationHistory()
  void chat.open(item.id).then(scrollToBottom)
}

async function sendAiMessage(): Promise<void> {
  const text = aiInput.value.trim()
  if (!text || streaming.value) return

  let conversationId = aiStore.activeConversationId
  if (conversationId == null) {
    const created = await aiStore.create({ notebookId: props.notebookId ?? undefined })
    if (!created) return
    conversationId = created.id
  }

  aiInput.value = ''
  chat.send(
    text,
    {
      conversationId,
      noteId: props.noteId ?? undefined,
      notebookId: props.notebookId ?? undefined,
      selection: selectedText.value || undefined,
    },
    () => {
      // 首轮结束后标题由后端生成，重新拉一次列表
      void aiStore.load('NOTE')
    },
  )
}

/** 中文输入法拼写期间按 Enter 是确认候选词，不能当成发送 */
function onKeydown(event: KeyboardEvent): void {
  if (event.key !== 'Enter' || event.shiftKey) return
  if (event.isComposing) return
  event.preventDefault()
  void sendAiMessage()
}

function scrollToBottom(): void {
  const container = aiConversationRef.value
  if (container) {
    container.scrollTop = container.scrollHeight
  }
}
</script>

<style scoped>
.side-tab, .icon-button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 6px;
  color: #71717a;
  transition: background-color .15s ease, color .15s ease;
}
.side-tab, .icon-button { height: 30px; width: 30px; }
.side-tab:hover, .icon-button:hover { background: #f0f0ee; color: #27272a; }
.side-tab-active { background: var(--mint); color: #247456; }
.side-panel-resizer { position: absolute; z-index: 20; top: 0; right: -3px; height: 100%; width: 6px; cursor: col-resize; }
.right-resizer { right: auto; left: -3px; }
.side-panel-resizer:hover { background: rgba(60, 146, 112, .2); }
.empty-state { border: 1px dashed #e4e4e7; border-radius: 6px; padding: 14px; font-size: 13px; line-height: 1.6; color: #a1a1aa; }
.link-note-row { display: flex; width: 100%; align-items: center; gap: 9px; border-radius: 6px; padding: 9px 8px; text-align: left; color: #52525b; font-size: 13px; }.link-note-row:hover { background: #e8f5ee; color: #247456; }
.ai-input { width: 100%; resize: none; border: 1px solid #e4e4e7; border-radius: 7px; background: #fafafa; padding: 9px 10px; outline: none; font-size: 13px; line-height: 1.5; }
.send-button { display: inline-flex; height: 30px; width: 30px; align-items: center; justify-content: center; border-radius: 6px; background: #d4d4d8; color: white; }
.send-button-active { background: #3c9270; }
.ai-conversation-wrap { position: relative; min-height: 0; flex: 1; }.ai-conversation-scroll { height: 100%; overflow: auto; scrollbar-gutter: stable; }
.ai-context-chip { display: inline-flex; max-width: 100%; align-items: center; gap: 5px; border-radius: 5px; background: #f0f4f2; padding: 5px 7px; color: #71717a; font-size: 11px; }
.ai-selection-hint { color: #247456; }
.ai-session-bar { position: relative; display: flex; min-height: 39px; align-items: center; border-top: 1px solid #e9e9e9; padding: 4px 9px; }
.ai-session-title { overflow: hidden; color: #a1a1aa; font-size: 12px; text-overflow: ellipsis; white-space: nowrap; }
.conversation-history-menu { position: absolute; z-index: 60; right: -2px; bottom: calc(100% + 7px); width: 286px; max-height: 340px; overflow-y: auto; border-radius: 10px; background: #fff; padding: 8px 0; box-shadow: 0 9px 26px rgba(24,24,27,.16); }.conversation-history-menu > p { padding: 5px 14px 8px; color: #71717a; font-size: 12px; font-weight: 700; text-transform: uppercase; }.conversation-history-menu button { display: flex; width: 100%; align-items: flex-start; gap: 10px; border-top: 1px solid #f0f0f0; padding: 10px 14px; text-align: left; color: #52525b; }.conversation-history-menu button:hover { background: #f4faf6; }.conversation-history-menu strong, .conversation-history-menu small { display: block; }.conversation-history-menu strong { font-size: 13px; font-weight: 500; }.conversation-history-menu small { margin-top: 3px; color: #a1a1aa; font-size: 11px; }
.ai-compose { padding: 8px 9px 40px; border-top: 1px solid #e9e9e9; background: #fff; }
.ai-compose-tools { display: flex; align-items: center; justify-content: space-between; gap: 7px; margin-top: 6px; white-space: nowrap; }
.ai-compose-hint { color: #a1a1aa; font-size: 11px; }
@media (max-width: 1180px) { .right-resizer + header ~ section { min-width: 0; } }
</style>
