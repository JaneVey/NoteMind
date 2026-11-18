import request from './request'
import type { Id } from '@/types/common'
import type { KnowledgeBase, KnowledgeDocument } from '@/types/knowledge'

export interface KnowledgeBasePayload {
  name: string
  description?: string
  icon?: string
  sortOrder?: number
}

export function getKnowledgeBases(keyword?: string): Promise<KnowledgeBase[]> {
  return request.get('/knowledge-bases', { params: { keyword: keyword || undefined } })
}

/** 拖拽排序：传完整 id 顺序，下标即新的 sort_order */
export function reorderKnowledgeBases(ids: Id[]): Promise<void> {
  return request.patch('/knowledge-bases/order', { ids })
}

export function createKnowledgeBase(data: KnowledgeBasePayload): Promise<KnowledgeBase> {
  return request.post('/knowledge-bases', data)
}

export function updateKnowledgeBase(id: Id, data: Partial<KnowledgeBasePayload>): Promise<KnowledgeBase> {
  return request.patch(`/knowledge-bases/${id}`, data)
}

/** 非空知识库默认拒绝删除；force=true 连同文档与知识块一起处理 */
export function deleteKnowledgeBase(id: Id, force = false): Promise<void> {
  return request.delete(`/knowledge-bases/${id}`, { params: { force } })
}
export function getDocuments(kbId: Id): Promise<KnowledgeDocument[]> { return request.get('/knowledge/documents', { params: { kbId } }) }
export function uploadDocument(kbId: Id, file: File): Promise<KnowledgeDocument> {
  const formData = new FormData()
  formData.append('file', file)
  formData.append('kbId', String(kbId))
  return request.post('/knowledge/document/upload', formData, { headers: { 'Content-Type': 'multipart/form-data' } })
}
export function deleteDocument(id: Id): Promise<void> { return request.delete(`/knowledge/document/${id}`) }
export function reparseDocument(id: Id): Promise<void> { return request.post(`/knowledge/document/${id}/reparse`) }
