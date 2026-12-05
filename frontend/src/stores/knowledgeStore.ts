import { defineStore } from 'pinia'
import { ref } from 'vue'
import { ApiError } from '@/api/request'
import {
  createKnowledgeBase as createBaseApi,
  deleteDocument as deleteDocApi,
  deleteKnowledgeBase as deleteBaseApi,
  getDocuments as fetchDocsApi,
  getKnowledgeBases as fetchBasesApi,
  reparseDocument as reparseDocApi,
  reorderKnowledgeBases as reorderBasesApi,
  updateKnowledgeBase as updateBaseApi,
  uploadDocument as uploadDocApi,
  updateDocument as updateDocApi,
} from '@/api/knowledge'
import type { Id } from '@/types/common'
import type { KnowledgeBase, KnowledgeDocument } from '@/types/knowledge'

export const useKnowledgeStore = defineStore('knowledge', () => {
  const knowledgeBases = ref<KnowledgeBase[]>([])
  const currentKbId = ref<Id | null>(null)
  const documents = ref<KnowledgeDocument[]>([])
  const currentDocument = ref<KnowledgeDocument | null>(null)
  const loading = ref(false)
  /** 最近一次失败的业务错误码，供调用方区分「知识库非空」这类分支 */
  const errorCode = ref<number | null>(null)

  function captureError(cause: unknown): void {
    errorCode.value = cause instanceof ApiError ? cause.code : null
  }

  async function fetchKnowledgeBases(keyword?: string): Promise<void> {
    loading.value = true
    try {
      knowledgeBases.value = await fetchBasesApi(keyword)
    } catch (error) {
      captureError(error)
      console.error('获取知识库列表失败', error)
    } finally {
      loading.value = false
    }
  }

  /** 拖拽排序：先本地重排，失败再拉一次列表还原 */
  async function reorderKnowledgeBases(ids: Id[]): Promise<boolean> {
    const byId = new Map(knowledgeBases.value.map((item) => [String(item.id), item]))
    const ordered = ids.map((id) => byId.get(String(id))).filter((item): item is KnowledgeBase => !!item)
    if (ordered.length === ids.length) {
      knowledgeBases.value = ordered
    }
    try {
      await reorderBasesApi(ids)
      return true
    } catch (error) {
      captureError(error)
      console.error('排序失败', error)
      await fetchKnowledgeBases()
      return false
    }
  }

  async function createKnowledgeBase(data: { name: string; icon?: string }): Promise<KnowledgeBase | null> {
    errorCode.value = null
    try {
      const base = await createBaseApi(data)
      knowledgeBases.value = [base, ...knowledgeBases.value]
      return base
    } catch (error) {
      captureError(error)
      console.error('创建知识库失败', error)
      return null
    }
  }

  async function updateKnowledgeBase(id: Id, data: { name?: string; icon?: string }): Promise<boolean> {
    errorCode.value = null
    try {
      const updated = await updateBaseApi(id, data)
      const index = knowledgeBases.value.findIndex((item) => item.id === id)
      if (index !== -1) {
        knowledgeBases.value[index] = updated
      }
      return true
    } catch (error) {
      captureError(error)
      console.error('更新知识库失败', error)
      return false
    }
  }

  /** @param force 非空知识库默认会被拒绝；force 时连同文档与知识块一起处理 */
  async function deleteKnowledgeBase(id: Id, force = false): Promise<boolean> {
    errorCode.value = null
    try {
      await deleteBaseApi(id, force)
      knowledgeBases.value = knowledgeBases.value.filter((item) => item.id !== id)
      if (currentKbId.value === id) {
        currentKbId.value = null
        documents.value = []
      }
      return true
    } catch (error) {
      captureError(error)
      console.error('删除知识库失败', error)
      return false
    }
  }

  function selectKnowledgeBase(id: Id): void {
    currentKbId.value = id
  }

  async function fetchDocuments(id: Id): Promise<void> {
    loading.value = true
    try {
      documents.value = await fetchDocsApi(id)
    } catch (error) {
      captureError(error)
      console.error('获取文档列表失败', error)
    } finally {
      loading.value = false
    }
  }

  async function uploadDocument(
    id: Id,
    file: File,
    onDuplicate: 'reject' | 'replace' | 'keep' = 'reject',
  ): Promise<KnowledgeDocument | null> {
    errorCode.value = null
    try {
      const document = await uploadDocApi(id, file, onDuplicate)
      documents.value = [document, ...documents.value.filter((item) => item.id !== document.id)]
      return document
    } catch (error) {
      captureError(error)
      console.error('上传失败', error)
      return null
    }
  }

  async function updateDocument(id: Id, data: { fileName?: string; tags?: string; knowledgeBaseId?: Id }): Promise<boolean> {
    errorCode.value = null
    try {
      const updated = await updateDocApi(id, data)
      const index = documents.value.findIndex((item) => item.id === id)
      if (index !== -1) {
        // 列表侧的 excerpt 只由列表接口返回，更新响应缺失时沿用原值，避免缩略图被清空
        const previous = documents.value[index]
        documents.value[index] = { ...updated, excerpt: updated.excerpt ?? previous.excerpt }
      }
      return true
    } catch (error) {
      captureError(error)
      console.error('更新文档失败', error)
      return false
    }
  }

  async function deleteDocument(id: Id): Promise<boolean> {
    try {
      await deleteDocApi(id)
      documents.value = documents.value.filter((item) => item.id !== id)
      return true
    } catch (error) {
      captureError(error)
      console.error('删除失败', error)
      return false
    }
  }

  async function reparseDocument(id: Id): Promise<boolean> {
    try {
      await reparseDocApi(id)
      const document = documents.value.find((item) => item.id === id)
      if (document) document.chunkStatus = 'processing'
      return true
    } catch (error) {
      captureError(error)
      console.error('重新解析失败', error)
      return false
    }
  }

  function backToList(): void {
    currentKbId.value = null
    documents.value = []
  }

  return {
    knowledgeBases,
    currentKbId,
    documents,
    currentDocument,
    loading,
    errorCode,
    fetchKnowledgeBases,
    reorderKnowledgeBases,
    createKnowledgeBase,
    updateKnowledgeBase,
    deleteKnowledgeBase,
    selectKnowledgeBase,
    fetchDocuments,
    uploadDocument,
    updateDocument,
    deleteDocument,
    reparseDocument,
    backToList,
  }
})
