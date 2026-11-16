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
        @retry="chat.retry"
        @switch-version="chat.switchVersion"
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

      <div v-if="visibleMessages.length" class="w-full shrink-0 px-6 pb-8">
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
import { useAiStore } from '@/stores/aiStore'
import { useChat } from '@/composables/useChat'
import type { Conversation } from '@/types/ai'
import type { Id } from '@/types/common'
import ChatComposer from './aichat/ChatComposer.vue'
import ConversationList from './aichat/ConversationList.vue'
import MessageList from './aichat/MessageList.vue'

type ConversationSummary = Pick<Conversation, 'id' | 'title'>

const store = useAiStore()
const { conversations, activeConversationId } = storeToRefs(store)
const chat = useChat({ onUpdate: scrollToBottom })
const { visibleMessages, streaming } = chat

const inputText = ref('')
const messageListRef = ref<InstanceType<typeof MessageList> | null>(null)

const pinnedConversations = computed(() => conversations.value.filter((item) => item.favorite))
const regularConversations = computed(() => conversations.value.filter((item) => !item.favorite))

onMounted(() => {
  void store.load('ASSISTANT')
})

function startNewChat(): void {
  store.activeConversationId = null
  chat.reset()
  inputText.value = ''
}

function selectConversation(item: ConversationSummary): void {
  store.activeConversationId = item.id
  inputText.value = ''
  void chat.open(item.id).then(scrollToBottom)
}

/** 右键菜单只切高亮，不重置消息与输入框 */
function activateConversation(id: Id): void {
  store.activeConversationId = id
}

function pinConversation(item: ConversationSummary): void {
  void store.setFavorite(item.id, true)
}

function unpinConversation(item: ConversationSummary): void {
  void store.setFavorite(item.id, false)
}

function renameConversation(payload: { id: Id; title: string }): void {
  void store.rename(payload.id, payload.title)
}

async function deleteConversation(id: Id): Promise<void> {
  const wasActive = store.activeConversationId === id
  await store.remove(id)
  if (wasActive) {
    chat.reset()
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
