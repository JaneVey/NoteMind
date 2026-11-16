<template>
  <Teleport to="body">
    <div class="search-dialog-backdrop" @click.self="emit('close')">
      <section class="search-dialog" :class="searchKeyword ? 'search-dialog-expanded' : ''" role="dialog" aria-modal="true">
        <div class="search-dialog-input">
          <Search class="h-5 w-5 shrink-0" />
          <input
            ref="searchInputRef"
            v-model="searchKeyword"
            autofocus
            placeholder="搜索对话内容..."
            @keydown.esc="emit('close')"
          />
          <button title="关闭搜索" @click="emit('close')"><X class="h-5 w-5" /></button>
        </div>

        <div v-if="searchKeyword" class="search-results scrollbar-thin">
          <p v-if="loading && !groups.length" class="search-hint">搜索中…</p>
          <p v-else-if="errorMessage && !groups.length" class="search-hint">{{ errorMessage }}</p>
          <p v-else-if="!groups.length" class="search-hint">没有匹配的对话</p>

          <section v-for="group in groups" :key="group.conversationId" class="search-group">
            <button class="search-group-title" @click="selectGroup(group)">
              <strong>{{ group.title }}</strong>
              <time>{{ formatRelativeTime(group.updatedAt) }}</time>
            </button>

            <button
              v-for="match in group.matches"
              :key="match.messageId"
              class="search-match"
              @click="selectGroup(group)"
            >
              <span class="search-role" :class="match.role === 'user' ? 'is-user' : 'is-assistant'">
                <User v-if="match.role === 'user'" class="h-4 w-4" />
                <Sparkles v-else class="h-4 w-4" />
              </span>
              <span class="search-snippet">
                {{ match.before }}<mark class="search-highlight">{{ match.keyword }}</mark>{{ match.after }}
              </span>
              <time class="search-time">{{ formatMessageTime(match.createdAt) }}</time>
            </button>
          </section>
        </div>
      </section>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { Search, Sparkles, User, X } from 'lucide-vue-next'
import { searchConversations } from '@/api/ai'
import { useAiStore } from '@/stores/aiStore'
import { formatMessageTime, formatRelativeTime } from '@/utils/format'
import type { Conversation, SearchGroup } from '@/types/ai'

const emit = defineEmits<{
  close: []
  select: [conversation: Pick<Conversation, 'id' | 'title'>]
}>()

const aiStore = useAiStore()
const searchInputRef = ref<HTMLInputElement | null>(null)
const searchKeyword = ref('')
const groups = ref<SearchGroup[]>([])
const loading = ref(false)
const errorMessage = ref('')

let debounceTimer: number | null = null
/** 请求序号：只接受最后一次输入对应的响应，避免旧结果覆盖新结果 */
let requestSeq = 0

watch(searchKeyword, () => {
  if (debounceTimer !== null) {
    window.clearTimeout(debounceTimer)
  }
  const keyword = searchKeyword.value.trim()
  if (!keyword) {
    groups.value = []
    loading.value = false
    errorMessage.value = ''
    return
  }
  loading.value = true
  debounceTimer = window.setTimeout(() => {
    void runSearch(keyword)
  }, 250)
})

async function runSearch(keyword: string): Promise<void> {
  const seq = ++requestSeq
  try {
    const result = await searchConversations(keyword, aiStore.origin)
    if (seq !== requestSeq) return
    groups.value = result
    errorMessage.value = ''
  } catch (error) {
    if (seq !== requestSeq) return
    console.error('搜索失败', error)
    groups.value = []
    errorMessage.value = '搜索失败，请稍后重试'
  } finally {
    if (seq === requestSeq) {
      loading.value = false
    }
  }
}

onMounted(() => {
  searchInputRef.value?.focus()
})

onBeforeUnmount(() => {
  if (debounceTimer !== null) window.clearTimeout(debounceTimer)
})

function selectGroup(group: SearchGroup): void {
  emit('select', { id: group.conversationId, title: group.title })
  emit('close')
}
</script>

<style scoped>
.search-dialog-backdrop {
  position: fixed;
  z-index: 200;
  inset: 0;
  display: flex;
  align-items: flex-start;
  justify-content: center;
  background: rgba(0, 0, 0, 0.34);
  padding: min(14vh, 150px) 20px 20px;
  backdrop-filter: blur(2px);
}

.search-dialog {
  width: min(100%, 800px);
  overflow: hidden;
  border: 1px solid #e2e2e2;
  border-radius: 24px;
  background: #ffffff;
  box-shadow: 0 22px 60px rgba(0, 0, 0, 0.23);
}

.search-dialog-input {
  display: flex;
  height: 72px;
  align-items: center;
  gap: 14px;
  padding: 0 19px;
  color: #333333;
}

.search-dialog-input input {
  min-width: 0;
  flex: 1;
  border: 0;
  background: transparent;
  color: #242424;
  font-size: 17px;
  outline: none;
}

.search-dialog-input input::placeholder {
  color: #959595;
}

.search-dialog-input button {
  display: inline-flex;
  height: 34px;
  width: 34px;
  align-items: center;
  justify-content: center;
  border-left: 1px solid #eeeeee;
  color: #8b8b8b;
}

.search-dialog-input button:hover {
  color: #333333;
}

.search-results {
  max-height: min(62vh, 600px);
  overflow-y: auto;
  border-top: 1px solid #eeeeee;
  padding: 6px 9px 12px;
}

.search-hint {
  padding: 16px 0 8px;
  text-align: center;
  color: #a0a0a0;
  font-size: 13px;
}

.search-group {
  padding: 6px 0 2px;
}

.search-group-title {
  display: flex;
  width: 100%;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  border-radius: 10px;
  padding: 8px 12px;
  color: #303030;
}

.search-group-title:hover {
  background: #f5f5f5;
}

.search-group-title strong {
  overflow: hidden;
  font-size: 15px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.search-group-title time {
  flex: 0 0 auto;
  color: #929292;
  font-size: 13px;
}

.search-match {
  display: flex;
  width: 100%;
  align-items: center;
  gap: 10px;
  border-radius: 10px;
  padding: 8px 12px 8px 18px;
  text-align: left;
  color: #52525b;
  transition: background-color 0.16s ease;
}

.search-match:hover {
  background: #f2f2f2;
}

.search-role {
  display: inline-flex;
  height: 26px;
  width: 26px;
  flex: 0 0 auto;
  align-items: center;
  justify-content: center;
  border-radius: 999px;
}

.search-role.is-user {
  background: #e8f4ee;
  color: #247456;
}

.search-role.is-assistant {
  background: #f1f1f0;
  color: #71717a;
}

.search-snippet {
  min-width: 0;
  flex: 1;
  overflow: hidden;
  font-size: 13px;
  line-height: 21px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.search-highlight {
  border-radius: 3px;
  background: #d9f2e5;
  padding: 0 2px;
  color: #1f6f4f;
  font-weight: 600;
}

.search-time {
  flex: 0 0 auto;
  color: #a1a1aa;
  font-size: 12px;
}
</style>
