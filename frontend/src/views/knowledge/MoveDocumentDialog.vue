<template>
  <div v-if="visible" class="fixed inset-0 z-[320] flex items-center justify-center bg-black/25" @click.self="emit('close')">
    <div class="flex h-[560px] w-[860px] max-w-[92vw] flex-col overflow-hidden rounded-xl border border-zinc-200 bg-white shadow-2xl">
      <header class="flex items-center justify-between border-b border-zinc-100 px-5 py-3.5">
        <h2 class="flex min-w-0 items-center gap-2 text-[15px] font-semibold text-zinc-900">
          <FileText class="h-4 w-4 shrink-0 text-zinc-400" />
          <span class="truncate">移动：{{ fileName }}</span>
        </h2>
        <button class="icon-btn" title="关闭" @click="emit('close')"><X class="h-5 w-5" /></button>
      </header>

      <div class="flex min-h-0 flex-1">
        <aside class="w-[280px] shrink-0 overflow-y-auto border-r border-zinc-100 p-3">
          <p class="px-2 pb-2 text-[12px] font-medium tracking-wide text-zinc-400">个人知识库</p>
          <button
            v-for="base in knowledgeBases"
            :key="base.id"
            class="move-base-row"
            :class="{ 'is-active': String(selectedBaseId) === String(base.id) }"
            @click="selectBase(base.id)"
          >
            <span class="move-base-icon">
              <NotebookGlyph :icon="base.icon" size="sm" />
            </span>
            <span class="truncate">{{ base.name }}</span>
          </button>
        </aside>

        <section class="min-w-0 flex-1 overflow-y-auto p-3">
          <p class="px-2 pb-2 text-[12px] font-medium tracking-wide text-zinc-400">
            {{ selectedBase?.name ?? '选择一个知识库' }} 中的内容
          </p>
          <p v-if="loading" class="px-2 py-4 text-[13px] text-zinc-400">加载中…</p>
          <p v-else-if="!targetDocuments.length" class="px-2 py-4 text-[13px] text-zinc-400">该知识库还没有内容</p>
          <div v-for="doc in targetDocuments" :key="doc.id" class="move-doc-row">
            <FileText class="h-4 w-4 shrink-0 text-zinc-300" />
            <span class="min-w-0 flex-1 truncate">{{ doc.fileName }}</span>
            <span class="shrink-0 text-[12px] text-zinc-300">{{ doc.fileType.toUpperCase() }}</span>
          </div>
        </section>
      </div>

      <footer class="flex justify-end gap-2 border-t border-zinc-100 px-5 py-3">
        <button class="dlg-secondary" @click="emit('close')">取消</button>
        <button class="dlg-primary" :disabled="!canMove" @click="move">移动至此</button>
      </footer>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { storeToRefs } from 'pinia'
import { FileText, X } from 'lucide-vue-next'
import { getDocuments } from '@/api/knowledge'
import { useKnowledgeStore } from '@/stores/knowledgeStore'
import type { Id } from '@/types/common'
import type { KnowledgeDocument } from '@/types/knowledge'
import NotebookGlyph from '../notebook/NotebookGlyph.vue'

const props = defineProps<{
  visible: boolean
  fileName: string
  currentBaseId: Id
}>()

const emit = defineEmits<{
  close: []
  moved: [targetBaseId: Id]
}>()

const store = useKnowledgeStore()
const { knowledgeBases } = storeToRefs(store)
const selectedBaseId = ref<Id | null>(null)
const targetDocuments = ref<KnowledgeDocument[]>([])
const loading = ref(false)

const selectedBase = computed(() => knowledgeBases.value.find((item) => String(item.id) === String(selectedBaseId.value)) ?? null)
const canMove = computed(() => selectedBaseId.value != null && String(selectedBaseId.value) !== String(props.currentBaseId))

watch(
  () => props.visible,
  async (visible) => {
    if (!visible) return
    selectedBaseId.value = null
    targetDocuments.value = []
  },
)

async function selectBase(id: Id): Promise<void> {
  selectedBaseId.value = id
  loading.value = true
  try {
    targetDocuments.value = await getDocuments(id)
  } catch (error) {
    console.error('加载目标知识库内容失败', error)
    targetDocuments.value = []
  } finally {
    loading.value = false
  }
}

function move(): void {
  if (!canMove.value || selectedBaseId.value == null) return
  emit('moved', selectedBaseId.value)
}
</script>

<style scoped>
.icon-btn { display: inline-flex; height: 28px; width: 28px; align-items: center; justify-content: center; border-radius: 6px; color: #71717a; }
.icon-btn:hover { background: #f0f0ee; color: #27272a; }
.move-base-icon {
  display: inline-flex;
  height: 20px;
  width: 20px;
  flex: 0 0 auto;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  border-radius: 4px;
}

.move-base-row { display: flex; width: 100%; align-items: center; gap: 9px; border-radius: 7px; padding: 8px 10px; text-align: left; font-size: 14px; color: #3f3f46; }
.move-base-row:hover { background: #f4f4f5; }
.move-base-row.is-active { background: #e8f5ee; color: #1f6f4f; font-weight: 600; }
.move-doc-row { display: flex; align-items: center; gap: 9px; border-radius: 7px; padding: 8px 10px; font-size: 13px; color: #71717a; }
.move-doc-row:hover { background: #f7f7f6; }
.dlg-secondary { height: 34px; border-radius: 7px; padding: 0 14px; font-size: 13px; color: #3f3f46; }
.dlg-secondary:hover { background: #f4f4f5; }
.dlg-primary { height: 34px; border-radius: 7px; background: #18181b; padding: 0 16px; font-size: 13px; font-weight: 500; color: #fff; }
.dlg-primary:hover:not(:disabled) { background: #27272a; }
.dlg-primary:disabled { opacity: .4; cursor: not-allowed; }
</style>
