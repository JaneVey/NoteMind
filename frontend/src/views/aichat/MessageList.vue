<template>
  <section v-if="messages.length" ref="scrollRef" class="flex-1 overflow-y-auto px-8 py-8" @scroll="handleScroll">
    <div class="mx-auto flex max-w-3xl flex-col gap-5">
      <MessageItem
        v-for="message in messages"
        :key="message.id"
        :message="message"
        :latest="message.id === latestMessageId || message.id === latestUserMessageId"
        :selectable="selectable"
        :selected="selectedIds?.has(String(message.id)) ?? false"
        :busy="streaming"
        :context-hint="message.id === latestMessageId ? contextHint : null"
        :context-full="contextFull"
        @retry="emit('retry', message)"
        @switch-version="(delta) => emit('switch-version', message, delta)"
        @switch-question-version="(delta) => emit('switch-question-version', message, delta)"
        @edit-question="(content) => emit('edit-question', message, content)"
        @toggle-select="emit('toggle-select', message)"
        @enter-selection="emit('enter-selection', message)"
        @new-chat="emit('new-chat')"
        @trim-context="emit('trim-context')"
      />
    </div>
  </section>

  <section v-else class="flex flex-1 flex-col items-center justify-center px-6 pb-8">
    <div class="flex flex-col items-center">
      <div class="mb-2 rounded-md border border-[#bcebd5] bg-[#effaf4] px-2.5 py-1 text-xs font-medium text-[#4f9c78]">
        笔记 · 知识库 · AI
      </div>
      <div class="font-black leading-none tracking-normal text-zinc-900 text-[58px]">NoteMind</div>
      <div class="mt-2 text-[15px] font-semibold tracking-[0.35em] text-zinc-600">AI ASSISTANT</div>
    </div>

    <slot name="composer" />
  </section>
</template>

<script setup lang="ts">
import { nextTick, ref } from 'vue'
import type { ChatMessage } from '@/types/ai'
import type { Id } from '@/types/common'
import MessageItem from './MessageItem.vue'

const props = withDefaults(defineProps<{
  messages: ChatMessage[]
  /** 最新一条回答的 id：它的工具栏常驻 */
  latestMessageId?: Id | null
  /** 最新一条提问的 id：同一轮里提问的工具栏也常驻 */
  latestUserMessageId?: Id | null
  /** 正在生成回答 */
  streaming?: boolean
  /** 上下文用量提示，只挂在最新一条回答上 */
  contextHint?: 'warn' | 'full' | null
  /** 上下文已满：禁用重新生成与编辑提问 */
  contextFull?: boolean
  /** 多选删除模式 */
  selectable?: boolean
  selectedIds?: Set<string>
}>(), {
  latestMessageId: null,
  latestUserMessageId: null,
  streaming: false,
  contextHint: null,
  contextFull: false,
  selectable: false,
  selectedIds: undefined,
})

const emit = defineEmits<{
  retry: [message: ChatMessage]
  'switch-version': [message: ChatMessage, delta: number]
  'switch-question-version': [message: ChatMessage, delta: number]
  'edit-question': [message: ChatMessage, content: string]
  'toggle-select': [message: ChatMessage]
  'enter-selection': [message: ChatMessage]
  'new-chat': []
  'trim-context': []
}>()

/** 滚动容器归本组件所有；父组件通过 ref 调用 scrollToBottom() */
const scrollRef = ref<HTMLElement | null>(null)
/** 用户是否贴着底部：贴着才跟随生成，往上翻看历史时不要把他拽回来 */
const atBottom = ref(true)
const BOTTOM_THRESHOLD = 40

function handleScroll(): void {
  const element = scrollRef.value
  if (!element) return
  atBottom.value = element.scrollHeight - element.scrollTop - element.clientHeight <= BOTTOM_THRESHOLD
}

/** @param force 忽略当前位置强制滚到底（发送、切换会话时用） */
function scrollToBottom(force = false): void {
  nextTick(() => {
    const element = scrollRef.value
    if (!element) return
    if (!force && !atBottom.value) return
    element.scrollTop = element.scrollHeight
    atBottom.value = true
  })
}

defineExpose({ scrollToBottom, atBottom })
</script>
