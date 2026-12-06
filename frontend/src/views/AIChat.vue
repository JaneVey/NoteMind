<template>
  <div class="flex h-full min-w-0 overflow-hidden bg-[#fdfdfc] text-zinc-800">
    <ConversationList
      :conversations="regularConversations"
      :pinned-conversations="pinnedConversations"
      :active-conversation-id="activeConversationId ?? ''"
      @new-chat="startNewChat"
      @select="selectConversation"
      @activate="activateConversation"
      @pin="pinConversation"
      @unpin="unpinConversation"
      @rename="renameConversation"
      @remove="deleteConversation"
      @reorder="reorderConversations"
    />

    <main class="relative flex min-w-0 flex-1 flex-col bg-[#fdfdfc]">
      <MessageList
        ref="messageListRef"
        :messages="visibleMessages"
        :latest-message-id="latestAssistantId"
        :latest-user-message-id="latestUserId"
        :streaming="streaming"
        :context-hint="contextLevel === 'ok' ? null : contextLevel"
        :context-full="contextLevel === 'full'"
        :selectable="selectionMode"
        :selected-ids="selectedIds"
        @retry="chat.retry"
        @switch-version="chat.switchVersion"
        @switch-question-version="chat.switchQuestionVersion"
        @edit-question="editQuestion"
        @new-chat="startNewChat"
        @trim-context="prepareTrim"
        @toggle-select="toggleSelect"
        @enter-selection="enterSelection"
      >
        <template #composer>
          <ChatComposer
            v-model="inputText"
            class="mt-8 w-full max-w-[920px]"
            placeholder="向 NoteMind AI 提问，或绑定知识库后检索资料"
            @send="sendMessage"
          />
        </template>
      </MessageList>

      <div v-if="selectionMode" class="selection-bar">
        <span class="selection-count">已选 {{ selectedIds.size }} 条</span>
        <div class="flex items-center gap-2">
          <button class="selection-delete" :disabled="!selectedIds.size || deleting" @click="deleteSelected">
            {{ deleting ? '删除中…' : '删除' }}
          </button>
          <button class="selection-close" title="退出删除模式" @click="exitSelection">
            <X class="h-4 w-4" />
          </button>
        </div>
      </div>

      <div v-else-if="visibleMessages.length" class="w-full shrink-0 px-6 pb-8">
        <div class="relative mx-auto w-full max-w-[920px]">
          <button
            v-if="!atBottom"
            class="jump-to-bottom"
            :class="streaming ? 'jump-to-bottom-loading' : ''"
            :title="streaming ? '正在生成，回到最新' : '回到最新'"
            @click="scrollToBottom(true)"
          >
            <ChevronDown class="h-4 w-4" />
          </button>
          <ChatComposer
            v-model="inputText"
            class="w-full"
            :placeholder="composerPlaceholder"
            :disabled="contextLevel === 'full'"
            @send="sendMessage"
          />
        </div>
      </div>
    </main>

    <ContextTrimDialog
      v-if="trimPlan"
      :rounds="trimPlan.rounds"
      @close="trimPlan = null"
      @confirm="confirmTrim"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { storeToRefs } from 'pinia'
import { X, ChevronDown } from 'lucide-vue-next'
import { deleteMessages } from '@/api/ai'
import { useAiStore } from '@/stores/aiStore'
import { useChat } from '@/composables/useChat'
import { useToast } from '@/composables/useToast'
import { estimateTokens } from '@/utils/tokens'
import type { ChatMessage, Conversation } from '@/types/ai'
import type { Id } from '@/types/common'
import ChatComposer from './aichat/ChatComposer.vue'
import ContextTrimDialog from './aichat/ContextTrimDialog.vue'
import ConversationList from './aichat/ConversationList.vue'
import MessageList from './aichat/MessageList.vue'

type ConversationSummary = Pick<Conversation, 'id' | 'title'>

const store = useAiStore()
const toast = useToast()
const { conversations, activeConversationId } = storeToRefs(store)
const chat = useChat({ onUpdate: scrollToBottom })
const { visibleMessages, streaming } = chat

const inputText = ref('')
const messageListRef = ref<InstanceType<typeof MessageList> | null>(null)

const pinnedConversations = computed(() => conversations.value.filter((item) => item.favorite))
const regularConversations = computed(() => conversations.value.filter((item) => !item.favorite))

const selectionMode = ref(false)
const selectedIds = ref<Set<string>>(new Set())
const deleting = ref(false)

/** 最新一条回答：它的工具栏常驻，其余消息悬停才出现 */
const latestAssistantId = computed<Id | null>(() => {
  for (let i = visibleMessages.value.length - 1; i >= 0; i -= 1) {
    const message = visibleMessages.value[i]
    if (message.role === 'assistant') return message.id ?? null
  }
  return null
})

/** 最新一条提问：与它的回答同属最后一轮，工具栏同样常驻 */
const latestUserId = computed<Id | null>(() => {
  for (let i = visibleMessages.value.length - 1; i >= 0; i -= 1) {
    const message = visibleMessages.value[i]
    if (message.role === 'user') return message.id ?? null
  }
  return null
})

/** 上下文预警：80% 提示，95% 禁止继续提问 */
const CONTEXT_WARN_RATIO = 0.8
const CONTEXT_FULL_RATIO = 0.95
const CONTEXT_DEFAULT_WINDOW = 32768
/** 窗口再满也要给回答本身留出位置 */
const CONTEXT_REPLY_RESERVE = 4096

const trimming = ref(false)
/** 待确认的清理方案；用户确认后才真正删除 */
const trimPlan = ref<{ ids: Id[]; rounds: number } | null>(null)

/** 上下文窗口取最近一条回答记下的值；旧数据没有这个字段时用默认值 */
const contextWindow = computed(() => {
  for (let i = chat.messages.value.length - 1; i >= 0; i -= 1) {
    const message = chat.messages.value[i]
    const window = message.metadata?.contextWindow
    if (message.role === 'assistant' && typeof window === 'number') return window
  }
  return CONTEXT_DEFAULT_WINDOW
})
// 预留回复空间，但至少要能用一半窗口；否则窗口配得比预留还小时会一上来就锁死
const contextBudget = computed(() => Math.max(contextWindow.value - CONTEXT_REPLY_RESERVE, contextWindow.value / 2))

function estimateMessages(messages: ChatMessage[]): number {
  // 系统提示与消息格式的固定开销估不准，按窗口的 5% 留一个底数；窗口配得很小时也不会被它撑满
  const overhead = Math.min(512, Math.round(contextBudget.value * 0.05))
  return messages.reduce((total, message) => total + estimateTokens(message.content) + 8, overhead)
}

/**
 * 已用量优先用服务端记录的真实值；删除消息后服务端会把它置空，改为按剩余内容估算。
 * 两个值都随消息一起从服务端返回，刷新页面、切换会话都不会回到旧值。
 */
const usedTokens = computed(() => chat.contextTokens.value ?? estimateMessages(chat.messages.value))

const contextLevel = computed<'ok' | 'warn' | 'full'>(() => {
  const ratio = usedTokens.value / contextBudget.value
  if (ratio >= CONTEXT_FULL_RATIO) return 'full'
  if (ratio >= CONTEXT_WARN_RATIO) return 'warn'
  return 'ok'
})

const composerPlaceholder = computed(() => contextLevel.value === 'full'
  ? '上下文已满，开启新对话后再继续提问'
  : '继续追问，或让 NoteMind AI 帮你整理成笔记')

/**
 * 一次问答作为一个整体：提问与它的所有回答一起选中/删除。
 * 点其中任意一边，另一边都会被带上。
 */
function pairIdsOf(message: ChatMessage): number[] {
  const ids: number[] = []
  const push = (id: Id | undefined): void => {
    if (typeof id === 'number' && !ids.includes(id)) {
      ids.push(id)
    }
  }
  const questionId = message.role === 'user' ? message.id : message.replyToMessageId
  push(message.id)
  if (questionId != null) {
    push(questionId)
    for (const item of chat.messages.value) {
      if (item.role === 'assistant'
          && item.replyToMessageId != null
          && String(item.replyToMessageId) === String(questionId)) {
        push(item.id)
      }
    }
  }
  return ids
}

function enterSelection(message: ChatMessage): void {
  selectionMode.value = true
  selectedIds.value = new Set(pairIdsOf(message).map(String))
}

function exitSelection(): void {
  selectionMode.value = false
  selectedIds.value = new Set()
}

function toggleSelect(message: ChatMessage): void {
  const ids = pairIdsOf(message).map(String)
  const next = new Set(selectedIds.value)
  const allSelected = ids.every((id) => next.has(id))
  for (const id of ids) {
    if (allSelected) {
      next.delete(id)
    } else {
      next.add(id)
    }
  }
  selectedIds.value = next
}

async function deleteSelected(): Promise<void> {
  const conversationId = store.activeConversationId
  if (conversationId == null || selectedIds.value.size === 0 || deleting.value) return
  const count = selectedIds.value.size
  deleting.value = true
  try {
    const conversationDeleted = await deleteMessages(conversationId, [...selectedIds.value])
    exitSelection()
    if (conversationDeleted) {
      store.activeConversationId = null
      chat.reset()
      inputText.value = ''
    } else {
      // 重新拉一次：删除后服务端会把上下文用量置空，由前端按剩余内容估算
      await chat.open(conversationId)
      scrollToBottom(true)
    }
    void store.load('ASSISTANT')
    toast.success(conversationDeleted ? '对话已清空并删除' : `已删除 ${count} 条消息`)
  } catch (error) {
    console.error('删除消息失败', error)
    toast.error('删除消息失败，请重试')
  } finally {
    deleting.value = false
  }
}

onMounted(() => {
  void store.load('ASSISTANT')
})

function startNewChat(): void {
  store.activeConversationId = null
  chat.reset()
  inputText.value = ''
  exitSelection()
}

function selectConversation(item: ConversationSummary): void {
  store.activeConversationId = item.id
  inputText.value = ''
  exitSelection()
  void chat.open(item.id).then(() => scrollToBottom(true))
}

/** 右键菜单只切高亮，不重置消息与输入框 */
function activateConversation(id: Id): void {
  store.activeConversationId = id
}

function pinConversation(item: ConversationSummary): void {
  void store.setFavorite(item.id, true).then((ok) => {
    if (ok) toast.success('已置顶')
    else toast.error('置顶失败')
  })
}

function unpinConversation(item: ConversationSummary): void {
  void store.setFavorite(item.id, false).then((ok) => {
    if (ok) toast.success('已取消置顶')
    else toast.error('取消置顶失败')
  })
}

function renameConversation(payload: { id: Id; title: string }): void {
  void store.rename(payload.id, payload.title).then((ok) => {
    if (ok) toast.success('对话已重命名')
    else toast.error('重命名失败')
  })
}

async function deleteConversation(id: Id): Promise<void> {
  const wasActive = store.activeConversationId === id
  const ok = await store.remove(id)
  if (!ok) {
    toast.error('删除对话失败')
    return
  }
  toast.success('对话已删除')
  if (wasActive) {
    chat.reset()
    exitSelection()
  }
}

function reorderConversations(payload: { sourceId: Id; targetId: Id }): void {
  store.reorder(payload.sourceId, payload.targetId)
}

async function sendMessage(): Promise<void> {
  const text = inputText.value.trim()
  if (!text || streaming.value || contextLevel.value === 'full') return

  let conversationId = store.activeConversationId
  if (conversationId == null) {
    const created = await store.create()
    if (!created) return
    conversationId = created.id
  }

  inputText.value = ''
  chat.send(text, { conversationId }, () => {
    // 首轮结束后标题与统计由后端生成，重新拉一次列表拿准确值
    void store.load('ASSISTANT')
  })
  // 发出后先定位一次；之后只有贴着底部时才跟随生成
  scrollToBottom(true)
}

/** 编辑提问：新提问作为该提问的下一个版本，回答独立于旧版本 */
function editQuestion(message: ChatMessage, content: string): void {
  const conversationId = store.activeConversationId
  if (conversationId == null || contextLevel.value === 'full') return
  chat.editQuestion(message, content, { conversationId }, () => {
    void store.load('ASSISTANT')
  })
}

/**
 * 算出要清理哪几轮，先交给用户确认。
 *
 * <p>按提问成组删除：编辑提问产生的多个版本与它们的回答必须一起删，
 * 否则会剩下没有提问的孤儿回答。
 */
function prepareTrim(): void {
  const conversationId = store.activeConversationId
  if (conversationId == null || trimming.value) return

  const raw = chat.messages.value.filter((item) => typeof item.id === 'number')
  if (!raw.length) return

  const groupKeyOf = new Map<string, string>()
  for (const message of raw) {
    if (message.role === 'user') {
      groupKeyOf.set(String(message.id), String(message.questionGroupId ?? message.id))
    }
  }

  const units: ChatMessage[][] = []
  const unitIndex = new Map<string, number>()
  for (const message of raw) {
    const key = message.role === 'user'
      ? groupKeyOf.get(String(message.id)) ?? String(message.id)
      : message.replyToMessageId != null
        ? groupKeyOf.get(String(message.replyToMessageId)) ?? `answer:${String(message.id)}`
        : `single:${String(message.id)}`
    const index = unitIndex.get(key)
    if (index === undefined) {
      unitIndex.set(key, units.length)
      units.push([message])
    } else {
      units[index].push(message)
    }
  }

  const target = contextBudget.value * 0.5
  let keepFrom = 0
  while (units.length - keepFrom > 1 && estimateMessages(units.slice(keepFrom).flat()) > target) {
    keepFrom += 1
  }
  if (keepFrom === 0) return

  trimPlan.value = {
    ids: units.slice(0, keepFrom).flat().map((message) => message.id as Id),
    rounds: keepFrom,
  }
}

/** 用户确认后执行删除：物理删除，删掉的内容既不显示也不再进入上下文 */
async function confirmTrim(): Promise<void> {
  const plan = trimPlan.value
  const conversationId = store.activeConversationId
  trimPlan.value = null
  if (!plan || conversationId == null || trimming.value) return

  trimming.value = true
  try {
    const deleted = await deleteMessages(conversationId, plan.ids)
    if (deleted) {
      store.activeConversationId = null
      chat.reset()
      inputText.value = ''
      void store.load('ASSISTANT')
      toast.success('对话已清空')
      return
    }
    await chat.open(conversationId)
    scrollToBottom(true)
    void store.load('ASSISTANT')
    toast.success('已清理较早的对话')
  } catch (error) {
    console.error('清理上下文失败', error)
    toast.error('清理失败，请重试')
  } finally {
    trimming.value = false
  }
}

function scrollToBottom(force = false): void {
  messageListRef.value?.scrollToBottom(force)
}

/** 是否贴着底部；翻看历史时显示「回到最新」按钮 */
const atBottom = computed(() => messageListRef.value?.atBottom ?? true)
</script>

<style scoped>
.selection-bar {
  position: absolute;
  z-index: 20;
  bottom: 24px;
  left: 50%;
  display: flex;
  align-items: center;
  gap: 16px;
  transform: translateX(-50%);
  border: 1px solid #e7e7e7;
  border-radius: 999px;
  background: #ffffff;
  padding: 8px 10px 8px 20px;
  box-shadow: 0 10px 30px rgba(24, 24, 27, 0.12);
}

.selection-count {
  color: #52525b;
  font-size: 13px;
  white-space: nowrap;
}

.selection-delete {
  border-radius: 999px;
  background: #2f8c6b;
  padding: 7px 18px;
  color: #ffffff;
  font-size: 13px;
}

.selection-delete:hover:not(:disabled) {
  background: #27785c;
}

.selection-delete:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.selection-close {
  display: inline-flex;
  height: 30px;
  width: 30px;
  align-items: center;
  justify-content: center;
  border-radius: 999px;
  color: #71717a;
}

.selection-close:hover {
  background: #f4f4f5;
}

.jump-to-bottom {
  position: absolute;
  right: 6px;
  bottom: calc(100% + 12px);
  display: inline-flex;
  height: 38px;
  width: 38px;
  align-items: center;
  justify-content: center;
  border: 1px solid #e7e7e7;
  border-radius: 999px;
  background: #ffffff;
  color: #52525b;
  box-shadow: 0 6px 18px rgba(24, 24, 27, 0.12);
  transition: background-color 0.16s ease;
}

.jump-to-bottom:hover {
  background: #f7f7f6;
}

/* 生成中的转圈：只画上边一段，绕按钮转 */
.jump-to-bottom-loading::after {
  content: '';
  position: absolute;
  inset: -2px;
  border: 2px solid transparent;
  border-top-color: #3b82f6;
  border-radius: 999px;
  animation: jump-spin 0.9s linear infinite;
}

@keyframes jump-spin {
  to {
    transform: rotate(360deg);
  }
}
</style>

