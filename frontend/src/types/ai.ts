import type { Id, IsoDateTime } from './common'
import type { ChunkSourceInfo } from './knowledge'

/**
 * AI 模块类型，对应后端 `com.notemind.ai` 与数据库表 `ai_*` / `prompt_shortcut`。
 */

/**
 * AI 供应商配置（数据库 `ai_config`）。
 *
 * <p>`apiKey` 只在创建/更新时提交，读取时后端只回显后四位。
 */
export interface AiConfig {
  id: Id
  userId: Id
  /** 供应商标识：siliconflow / deepseek / openai ... */
  providerName: string
  displayName: string
  /** 脱敏后的 Key，如 `sk-***abcd` */
  apiKeyMasked?: string
  apiBaseUrl: string
  /** 对话模型，如 deepseek-ai/DeepSeek-V4-Flash */
  chatModel: string
  /** 向量模型，如 BAAI/bge-m3（1024 维） */
  embeddingModel: string
  isActive: boolean
  sortOrder: number
  createdAt: IsoDateTime
  updatedAt: IsoDateTime
}

/** 会话的创建入口，决定它出现在哪个列表 */
export type ConversationOrigin = 'ASSISTANT' | 'NOTE' | 'KNOWLEDGE'

/** 会话（数据库 `ai_conversation`）。后端实体叫 `AiConversation`，前端不加 `Ai` 前缀 */
export interface Conversation {
  id: Id
  userId: Id
  title: string
  /** 创建入口；三个列表各自只看自己的 */
  origin: ConversationOrigin
  /** 默认思路范围，仅笔记侧边栏创建的会话有值 */
  notebookId: Id | null
  /** 最近一次使用的供应商，用于恢复下拉选中项 */
  providerName: string | null
  model: string | null
  /** 是否置顶。后端属性名沿用 favorite（对应列 is_favorite） */
  favorite: boolean
  messageCount: number
  tokenUsage: number
  createdAt: IsoDateTime
  updatedAt: IsoDateTime
}

export type MessageRole = 'user' | 'assistant' | 'system'

/** 一条消息在本轮实际使用的上下文与用量，对应后端 `MessageMetadata` */
export interface MessageMetadata {
  notebookId?: Id | null
  noteId?: Id | null
  selectionLength?: number | null
  knowledgeBaseIds?: Id[] | null
  usage?: {
    promptTokens?: number | null
    completionTokens?: number | null
  } | null
  /** 本轮使用的模型上下文窗口 */
  contextWindow?: number | null
  model?: string | null
  provider?: string | null
  /** 本轮回答耗时，毫秒 */
  elapsedMs?: number | null
}

/** 消息（数据库 `ai_message`） */
export interface ChatMessage {
  id?: Id
  conversationId?: Id
  role: MessageRole
  content: string
  metadata?: MessageMetadata | null
  /**
   * 思考链。数据库里是独立列 `reasoning_content` —— 它可能和正文一样长，
   * 塞进 JSONB 的 `metadata` 会让它显著膨胀。
   *
   * <p>流式响应默认不返回思考链，必须显式传参（见后端 `app.ai.thinking-param`）。
   */
  reasoningContent?: string
  tokens?: number
  /** 引用来源（RAG 模式下才有） */
  citations?: ChunkSourceInfo[]
  createdAt?: IsoDateTime
  /** 助手消息指向它回答的那条用户消息；同一提问的多次回答共享这个值 */
  replyToMessageId?: Id
  /** 编辑提问产生的版本指向原始提问；为空表示自己就是原提问 */
  questionGroupId?: Id | null
  /** 仅前端使用：同一提问的多个版本里当前显示的是第几个（从 0 开始） */
  questionVersionIndex?: number
  /** 仅前端使用：同一提问共有几个版本 */
  questionVersionTotal?: number
  /** 仅前端使用：同一提问的多个回答里当前显示的是第几个（从 0 开始） */
  versionIndex?: number
  /** 仅前端使用：同一提问共有几个回答 */
  versionTotal?: number
  /** 仅前端使用的流式状态 */
  streaming?: boolean
  /** 仅前端使用 */
  error?: string
}

/**
 * 快捷指令（数据库 `prompt_shortcut`）。
 *
 * <p>`prompt` 里的占位符是 `{selection}`，**不是 `{content}`** ——
 * 写错的话预设指令会把字面量直接发给大模型。
 */
export interface PromptShortcut {
  id: Id
  userId: Id
  name: string
  prompt: string
  description: string | null
  /** 系统预设不可删除 */
  isPreset: boolean
  sortOrder: number
  isEnabled: boolean
  createdAt: IsoDateTime
  updatedAt: IsoDateTime
}

/**
 * SSE 流式分片，与后端 `ChatStreamChunk` 一一对应。
 *
 * <p>`done` 是显式结束标记，前端必须据此收尾：Vite 开发代理不会关闭 SSE 连接，
 * 只靠"流关闭"判断结束会让界面永远停在"生成中"。
 */
export interface ChatStreamChunk {
  type: 'reasoning' | 'content' | 'done' | 'error'
  text: string
}

/** 搜索命中：关键词被拆成三段，前端直接拼接并高亮中间段 */
export interface SearchMatch {
  messageId: Id
  role: MessageRole
  before: string
  keyword: string
  after: string
  createdAt: IsoDateTime
}

/** 按会话聚合的搜索结果 */
export interface SearchGroup {
  conversationId: Id
  title: string
  updatedAt: IsoDateTime
  matches: SearchMatch[]
}

/**
 * 一个会话的消息与上下文用量。
 *
 * <p>`contextTokens` 是最后一次回答实际发给模型的量；删除消息后为 null，
 * 说明这个值已经对不上剩余内容，改用按字数估算。
 */
export interface ConversationMessages {
  messages: ChatMessage[]
  contextTokens: number | null
}

/** 发起流式对话的请求体 */
export interface ChatRequest {
  content: string
  conversationId?: Id
  /** 本次参考的笔记 */
  noteId?: Id
  /** 本次的默认思路范围（笔记本）；后端在未显式传时用会话的 notebookId 兜底 */
  notebookId?: Id
  /** 选中块内容，有值时优先于整篇笔记 */
  selection?: string
  /** 编辑提问时传入被编辑的用户消息 id */
  editMessageId?: Id
}
