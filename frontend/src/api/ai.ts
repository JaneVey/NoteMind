import request from './request'
import type {
  Conversation,
  ConversationMessages,
  ConversationOrigin,
  SearchGroup,
} from '@/types/ai'
import type { Id } from '@/types/common'

export interface CreateConversationRequest {
  title?: string
  origin?: ConversationOrigin
  notebookId?: Id
}

export function getConversations(origin: ConversationOrigin): Promise<Conversation[]> {
  return request.get('/ai/conversations', { params: { origin } })
}

export function createConversation(data: CreateConversationRequest): Promise<Conversation> {
  return request.post('/ai/conversations', data)
}

export function getMessages(conversationId: Id): Promise<ConversationMessages> {
  return request.get(`/ai/conversations/${conversationId}/messages`)
}

export function renameConversation(id: Id, title: string): Promise<Conversation> {
  return request.patch(`/ai/conversations/${id}`, { title })
}

export function favoriteConversation(id: Id, favorite: boolean): Promise<Conversation> {
  return request.patch(`/ai/conversations/${id}/favorite`, { favorite })
}

export function deleteConversation(id: Id): Promise<void> {
  return request.delete(`/ai/conversations/${id}`)
}

/** 批量删除消息（提问与对应回答一起删）；返回会话是否因删空而被一并删除 */
export function deleteMessages(conversationId: Id, messageIds: Id[]): Promise<boolean> {
  return request.post(`/ai/conversations/${conversationId}/messages/delete`, { messageIds })
}

/** 按关键词检索消息正文，按会话聚合返回 */
export function searchConversations(keyword: string, origin: ConversationOrigin): Promise<SearchGroup[]> {
  return request.get('/ai/conversations/search', { params: { q: keyword, origin } })
}

export const URL_SEND_CHAT = '/ai/chat/stream'
export const URL_RETRY_CHAT = '/ai/chat/retry'
