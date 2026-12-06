import { computed, ref } from 'vue'
import { getMessages, URL_RETRY_CHAT, URL_SEND_CHAT } from '@/api/ai'
import { streamChat } from '@/utils/sse'
import type { ChatMessage, ChatRequest } from '@/types/ai'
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
  /** 最后一次回答真实使用的上下文 token 数；删除消息后服务端置空 */
  const contextTokens = ref<number | null>(null)
  /** 每条提问当前展示的回答下标；没有记录时表示最新一条 */
  const versionIndex = ref<Record<string, number>>({})
  /** 每条提问当前展示的版本下标；没有记录时表示最新版本 */
  const questionVersionIndex = ref<Record<string, number>>({})
  let controller: AbortController | null = null
  let seq = 0

  /** 编辑过的提问共享原始提问 id，用它把多个版本归到一组 */
  function questionGroupKey(message: ChatMessage): string {
    return String(message.questionGroupId ?? message.id)
  }

  const visibleMessages = computed<ChatMessage[]>(() => {
    const list = messages.value

    // 1. 提问分组：同一道提问的多个版本按出现顺序排好
    const questionVersions = new Map<string, ChatMessage[]>()
    const userIds = new Set<string>()
    for (const message of list) {
      if (message.role !== 'user') continue
      userIds.add(String(message.id))
      const key = questionGroupKey(message)
      const versions = questionVersions.get(key)
      if (versions) versions.push(message)
      else questionVersions.set(key, [message])
    }

    // 2. 每组当前显示哪个版本，默认最后一个（最新）
    const activeQuestionIds = new Map<string, string>()
    for (const [key, versions] of questionVersions) {
      const wanted = questionVersionIndex.value[key] ?? versions.length - 1
      const index = Math.min(Math.max(wanted, 0), versions.length - 1)
      activeQuestionIds.set(key, String(versions[index].id))
    }

    // 3. 同一道提问的多次回答（重新生成产生）
    const answers = new Map<string, ChatMessage[]>()
    for (const message of list) {
      if (message.role !== 'assistant' || message.replyToMessageId == null) continue
      const key = String(message.replyToMessageId)
      const group = answers.get(key)
      if (group) group.push(message)
      else answers.set(key, [message])
    }

    // 4. 提问在它第一次出现的位置输出当前版本，紧接着输出该版本的当前回答；
    //    其余版本及其回答都跳过，避免同一道提问出现两次
    const out: ChatMessage[] = []
    const emitted = new Set<string>()
    for (const message of list) {
      if (message.role === 'user') {
        const key = questionGroupKey(message)
        if (emitted.has(key)) continue
        emitted.add(key)

        const versions = questionVersions.get(key) ?? [message]
        const activeId = activeQuestionIds.get(key)
        const index = Math.max(0, versions.findIndex((item) => String(item.id) === activeId))
        const question = versions[index] ?? message
        out.push({ ...question, questionVersionIndex: index, questionVersionTotal: versions.length })

        const group = answers.get(String(question.id))
        if (group?.length) {
          const answerIndex = Math.min(
            versionIndex.value[String(question.id)] ?? group.length - 1,
            group.length - 1,
          )
          out.push({ ...group[answerIndex], versionIndex: answerIndex, versionTotal: group.length })
        }
        continue
      }

      if (message.role === 'assistant' && message.replyToMessageId != null) {
        // 回答已在它的提问位置输出；提问已不存在的旧数据仍按原位置显示
        if (!userIds.has(String(message.replyToMessageId))) out.push(message)
        continue
      }

      out.push(message)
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
      const payload = await getMessages(conversationId)
      messages.value = payload.messages
      contextTokens.value = payload.contextTokens
      versionIndex.value = {}
      questionVersionIndex.value = {}
    } catch (error) {
      console.error('加载消息失败', error)
      messages.value = []
    }
  }

  function reset(): void {
    stop()
    messages.value = []
    versionIndex.value = {}
    questionVersionIndex.value = {}
    contextTokens.value = null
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
      messages.value = loaded.messages
      contextTokens.value = loaded.contextTokens
      // 回答翻页回到最新一条；提问版本不重置 —— 用户可能正停在某个旧版本上重试
      versionIndex.value = {}
    } catch (error) {
      console.error('刷新消息失败', error)
    }
  }

  /**
   * 把一次流式回复写进 reply。三种发起方式（新消息、重新生成、编辑提问）的收尾逻辑一致，
   * 区别只在请求体与是否占用新的一条消息。
   *
   * @param onUpdate 每次有新增时调用；传 null 表示这次不跟随滚动（编辑靠前的提问时用）
   */
  function streamReply(
    url: string,
    body: ChatRequest | { conversationId: Id; messageId: Id },
    conversationId: Id,
    reply: ChatMessage,
    onDone?: () => void,
    onUpdate: (() => void) | null = options.onUpdate ?? null,
  ): void {
    streaming.value = true
    controller = new AbortController()

    streamChat(
      `/api${url}`,
      body,
      {
        onReasoning(text) {
          reply.reasoningContent = (reply.reasoningContent ?? '') + text
          onUpdate?.()
        },
        onContent(text) {
          reply.content += text
          onUpdate?.()
        },
        onDone() {
          reply.streaming = false
          streaming.value = false
          controller = null
          void refresh(conversationId)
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

    streamReply(URL_SEND_CHAT, {
      conversationId: context.conversationId,
      content,
      noteId: context.noteId,
      notebookId: context.notebookId,
      selection: context.selection,
    }, context.conversationId, reply, onDone)
  }

  /**
   * 编辑提问：新提问作为该提问的下一个版本保存，回答与旧版本互不相干。
   *
   * @param onDone 正常结束后调用；出错时不会调用
   */
  function editQuestion(question: ChatMessage, content: string, context: ChatContext,
                        onDone?: () => void): void {
    if (streaming.value) return
    // 只有服务端返回过的提问才有真实 id，本地流式消息不能编辑
    if (typeof question.id !== 'number') return

    errorMessage.value = ''
    activeConversationId.value = context.conversationId

    const groupKey = questionGroupKey(question)
    const localQuestionId = nextId('user')
    messages.value.push({
      id: localQuestionId,
      role: 'user',
      content,
      questionGroupId: question.questionGroupId ?? question.id,
    })
    messages.value.push({
      id: nextId('assistant'),
      role: 'assistant',
      content: '',
      reasoningContent: '',
      streaming: true,
      replyToMessageId: localQuestionId,
    })
    const reply = messages.value[messages.value.length - 1]

    // 新版本一定是最新的：清掉翻页记录，让它默认显示
    if (questionVersionIndex.value[groupKey] !== undefined) {
      const next = { ...questionVersionIndex.value }
      delete next[groupKey]
      questionVersionIndex.value = next
    }

    streamReply(URL_SEND_CHAT, {
      conversationId: context.conversationId,
      content,
      editMessageId: question.id,
      noteId: context.noteId,
      notebookId: context.notebookId,
    }, context.conversationId, reply, onDone, null)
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

    streamReply(URL_RETRY_CHAT, { conversationId, messageId: message.id },
      conversationId, reply)
  }

  function switchQuestionVersion(message: ChatMessage, delta: number): void {
    const key = questionGroupKey(message)
    const total = message.questionVersionTotal ?? 1
    const current = message.questionVersionIndex ?? total - 1
    const next = Math.max(0, Math.min(total - 1, current + delta))
    questionVersionIndex.value = { ...questionVersionIndex.value, [key]: next }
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
    contextTokens,
    open,
    reset,
    stop,
    send,
    retry,
    editQuestion,
    switchVersion,
    switchQuestionVersion,
  }
}
