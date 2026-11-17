import { computed, ref } from 'vue'
import { getMessages, URL_RETRY_CHAT, URL_SEND_CHAT } from '@/api/ai'
import { streamChat } from '@/utils/sse'
import type { ChatMessage } from '@/types/ai'
import type { Id } from '@/types/common'

/** 一次发送所需的上下文。笔记与选中块都是每次请求携带，不绑定在会话上 */
export interface ChatContext {
  conversationId: Id
  noteId?: Id
  notebookId?: Id
  selection?: string
}

export interface UseChatOptions {
  /** 正文或思考有新增时调用，用于把消息列表滚到底部 */
  onUpdate?: () => void
}

/**
 * 一次对话的状态：消息、流式标记、版本翻页与取消。
 *
 * <p>状态属于调用它的组件，不是全局 store —— 主页与笔记侧边栏各自持有一份，
 * 同时打开也不会互相覆盖。
 *
 * <p>同一提问的多次回答（重新生成）靠 {@code replyToMessageId} 归组，
 * 默认只显示最新一条，其余通过版本翻页查看。
 */
export function useChat(options: UseChatOptions = {}) {
  const messages = ref<ChatMessage[]>([])
  const streaming = ref(false)
  const errorMessage = ref('')
  const activeConversationId = ref<Id | null>(null)
  /** 每条提问当前展示的回答下标；没有记录时表示最新一条 */
  const versionIndex = ref<Record<string, number>>({})
  let controller: AbortController | null = null
  let seq = 0

  const visibleMessages = computed<ChatMessage[]>(() => {
    const out: ChatMessage[] = []
    const seen = new Set<string>()
    for (const message of messages.value) {
      if (message.role !== 'assistant' || message.replyToMessageId == null) {
        out.push(message)
        continue
      }
      const key = String(message.replyToMessageId)
      if (seen.has(key)) {
        continue
      }
      seen.add(key)
      const group = messages.value.filter(
        (item) => item.role === 'assistant'
          && item.replyToMessageId != null
          && String(item.replyToMessageId) === key,
      )
      const index = Math.min(versionIndex.value[key] ?? group.length - 1, group.length - 1)
      out.push({ ...group[index], versionIndex: index, versionTotal: group.length })
    }
    return out
  })

  function nextId(prefix: string): string {
    seq += 1
    return `${prefix}-${Date.now()}-${seq}`
  }

  async function open(conversationId: Id): Promise<void> {
    stop()
    errorMessage.value = ''
    activeConversationId.value = conversationId
    try {
      messages.value = await getMessages(conversationId)
      versionIndex.value = {}
    } catch (error) {
      console.error('加载消息失败', error)
      messages.value = []
    }
  }

  function reset(): void {
    stop()
    messages.value = []
    versionIndex.value = {}
    errorMessage.value = ''
    activeConversationId.value = null
  }

  function stop(): void {
    if (!controller) return
    controller.abort()
    controller = null
    streaming.value = false
    const last = messages.value.at(-1)
    if (last?.streaming) {
      last.streaming = false
    }
  }

  /** 流结束后用服务端数据覆盖本地消息：拿到真实消息 id 与版本分组 */
  async function refresh(conversationId: Id): Promise<void> {
    try {
      const loaded = await getMessages(conversationId)
      if (String(activeConversationId.value) !== String(conversationId)) {
        return
      }
      messages.value = loaded
      versionIndex.value = {}
    } catch (error) {
      console.error('刷新消息失败', error)
    }
  }

  /**
   * 发送一条消息并接收流式回复。
   *
   * @param onDone 正常结束后调用；出错时不会调用
   */
  function send(content: string, context: ChatContext, onDone?: () => void): void {
    if (streaming.value) return
    errorMessage.value = ''
    activeConversationId.value = context.conversationId

    messages.value.push({ id: nextId('user'), role: 'user', content })
    messages.value.push({
      id: nextId('assistant'),
      role: 'assistant',
      content: '',
      reasoningContent: '',
      streaming: true,
    })
    // 取数组里的代理对象：直接改 push 前的原始对象不会触发视图更新
    const reply = messages.value[messages.value.length - 1]

    streaming.value = true
    controller = new AbortController()

    streamChat(
      `/api${URL_SEND_CHAT}`,
      {
        conversationId: context.conversationId,
        content,
        noteId: context.noteId,
        notebookId: context.notebookId,
        selection: context.selection,
      },
      {
        onReasoning(text) {
          reply.reasoningContent = (reply.reasoningContent ?? '') + text
          options.onUpdate?.()
        },
        onContent(text) {
          reply.content += text
          options.onUpdate?.()
        },
        onDone() {
          reply.streaming = false
          streaming.value = false
          controller = null
          void refresh(context.conversationId)
          onDone?.()
        },
        onError(message) {
          reply.streaming = false
          reply.error = message
          errorMessage.value = message
          streaming.value = false
          controller = null
        },
      },
      { signal: controller.signal },
    )
  }

  /** 老回答没有 reply_to_message_id，按 id 往前找最近的一条用户消息 */
  function findReplyToId(message: ChatMessage): Id | null {
    if (message.replyToMessageId != null) {
      return message.replyToMessageId
    }
    const index = messages.value.findIndex((item) => item.id === message.id)
    for (let i = index - 1; i >= 0; i -= 1) {
      const item = messages.value[i]
      if (item.role === 'user' && typeof item.id === 'number') {
        return item.id
      }
    }
    return null
  }

  /** 重新生成：旧回答保留，新回答作为同一提问的下一个版本 */
  function retry(message: ChatMessage): void {
    if (streaming.value) return
    const conversationId = activeConversationId.value
    // 只有服务端返回过的消息才有真实 id，本地流式消息不能重试
    if (conversationId == null || typeof message.id !== 'number') {
      return
    }
    const replyToId = findReplyToId(message)
    if (replyToId == null) {
      return
    }
    const groupKey = String(replyToId)

    errorMessage.value = ''
    messages.value.push({
      id: nextId('assistant'),
      role: 'assistant',
      content: '',
      reasoningContent: '',
      streaming: true,
      replyToMessageId: replyToId,
    })
    const reply = messages.value[messages.value.length - 1]

    if (versionIndex.value[groupKey] !== undefined) {
      const next = { ...versionIndex.value }
      delete next[groupKey]
      versionIndex.value = next
    }

    streaming.value = true
    controller = new AbortController()

    streamChat(
      `/api${URL_RETRY_CHAT}`,
      { conversationId, messageId: message.id },
      {
        onReasoning(text) {
          reply.reasoningContent = (reply.reasoningContent ?? '') + text
          options.onUpdate?.()
        },
        onContent(text) {
          reply.content += text
          options.onUpdate?.()
        },
        onDone() {
          reply.streaming = false
          streaming.value = false
          controller = null
          void refresh(conversationId)
        },
        onError(msg) {
          reply.streaming = false
          reply.error = msg
          errorMessage.value = msg
          streaming.value = false
          controller = null
        },
      },
      { signal: controller.signal },
    )
  }

  function switchVersion(message: ChatMessage, delta: number): void {
    if (message.replyToMessageId == null) return
    const key = String(message.replyToMessageId)
    const total = message.versionTotal ?? 1
    const current = message.versionIndex ?? total - 1
    const next = Math.max(0, Math.min(total - 1, current + delta))
    versionIndex.value = { ...versionIndex.value, [key]: next }
  }

  return {
    messages,
    visibleMessages,
    streaming,
    errorMessage,
    activeConversationId,
    open,
    reset,
    stop,
    send,
    retry,
    switchVersion,
  }
}
