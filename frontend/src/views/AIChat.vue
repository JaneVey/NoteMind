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
        :selectable="selectionMode"
        :selected-ids="selectedIds"
        @retry="chat.retry"
        @switch-version="chat.switchVersion"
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
        <ChatComposer
          v-model="inputText"
          class="mx-auto w-full max-w-[920px]"
          placeholder="继续追问，或让 NoteMind AI 帮你整理成笔记"
          @send="sendMessage"
        />
      </div>
    </main>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { storeToRefs } from 'pinia'
import { X } from 'lucide-vue-next'
import { deleteMessages } from '@/api/ai'
import { useAiStore } from '@/stores/aiStore'
import { useChat } from '@/composables/useChat'
import { useToast } from '@/composables/useToast'
import type { ChatMessage, Conversation } from '@/types/ai'
import type { Id } from '@/types/common'
import ChatComposer from './aichat/ChatComposer.vue'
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
      await chat.open(conversationId)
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
  void chat.open(item.id).then(scrollToBottom)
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
  if (!text || streaming.value) return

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
}

function scrollToBottom(): void {
  messageListRef.value?.scrollToBottom()
}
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
</style>

