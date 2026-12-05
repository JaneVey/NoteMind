import { defineStore } from 'pinia'
import { ref } from 'vue'
import * as aiApi from '@/api/ai'
import type { Conversation, ConversationOrigin } from '@/types/ai'
import type { Id } from '@/types/common'

/**
 * 会话列表状态。
 *
 * <p>只负责「列表」：消息与流式过程属于 {@code useChat}，不放在全局 store 里 ——
 * 否则主页与笔记侧边栏同时打开会互相覆盖。
 *
 * <p>列表按 {@code origin} 分区，一个页面同一时刻只展示一种入口的会话。
 */
export const useAiStore = defineStore('ai', () => {
  const conversations = ref<Conversation[]>([])
  const origin = ref<ConversationOrigin>('ASSISTANT')
  const activeConversationId = ref<Id | null>(null)
  const loading = ref(false)

  async function load(listOrigin: ConversationOrigin = 'ASSISTANT'): Promise<void> {
    origin.value = listOrigin
    loading.value = true
    try {
      conversations.value = await aiApi.getConversations(listOrigin)
    } catch (error) {
      console.error('获取会话列表失败', error)
    } finally {
      loading.value = false
    }
  }

  async function create(options?: { title?: string; notebookId?: Id }): Promise<Conversation | null> {
    try {
      const conversation = await aiApi.createConversation({ ...options, origin: origin.value })
      conversations.value.unshift(conversation)
      activeConversationId.value = conversation.id
      return conversation
    } catch (error) {
      console.error('创建会话失败', error)
      return null
    }
  }

  async function rename(id: Id, title: string): Promise<boolean> {
    try {
      patch(await aiApi.renameConversation(id, title))
      return true
    } catch (error) {
      console.error('重命名会话失败', error)
      return false
    }
  }

  async function setFavorite(id: Id, favorite: boolean): Promise<boolean> {
    try {
      patch(await aiApi.favoriteConversation(id, favorite))
      return true
    } catch (error) {
      console.error('更新置顶失败', error)
      return false
    }
  }

  async function remove(id: Id): Promise<boolean> {
    try {
      await aiApi.deleteConversation(id)
      conversations.value = conversations.value.filter((item) => item.id !== id)
      if (activeConversationId.value === id) {
        activeConversationId.value = null
      }
      return true
    } catch (error) {
      console.error('删除会话失败', error)
      return false
    }
  }

  /** 拖拽排序只改本地顺序，不持久化 */
  function reorder(sourceId: Id, targetId: Id): void {
    const from = conversations.value.findIndex((item) => item.id === sourceId)
    const to = conversations.value.findIndex((item) => item.id === targetId)
    if (from === -1 || to === -1) return
    const [moved] = conversations.value.splice(from, 1)
    const insertAt = from < to ? to - 1 : to
    conversations.value.splice(insertAt, 0, moved)
  }

  function patch(updated: Conversation): void {
    const index = conversations.value.findIndex((item) => item.id === updated.id)
    if (index !== -1) {
      conversations.value[index] = updated
    }
  }

  return {
    conversations,
    origin,
    activeConversationId,
    loading,
    load,
    create,
    rename,
    setFavorite,
    remove,
    reorder,
  }
})
