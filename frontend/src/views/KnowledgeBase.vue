<template>
  <div class="flex h-full min-w-0 overflow-hidden bg-white text-zinc-800">
    <!-- 知识库列表 - resizable -->
    <aside
      ref="listRef"
      :style="{ width: listVisible ? effectiveListWidth + 'px' : '0px' }"
      :class="[
        'flex min-w-0 shrink-0 flex-col bg-[#fdfdfc]',
        listVisible ? 'border-r border-zinc-100' : 'overflow-hidden border-0'
      ]"
    >
      <header class="flex h-14 items-center justify-between px-4">
        <button class="kb-icon" title="收起侧栏" @click="toggleList">
          <PanelLeftClose class="h-[18px] w-[18px]" />
        </button>
        <div class="flex items-center gap-1">
          <button class="kb-icon" :class="searchOpen ? 'bg-[#eaf5ef] text-[#2f7d5e]' : ''" title="搜索知识库" @click="searchOpen = !searchOpen">
            <Search class="h-[19px] w-[19px]" />
          </button>
          <button class="kb-mini-icon" title="创建知识库" @click="openCreate">
            <Plus class="h-4 w-4" />
          </button>
        </div>
      </header>

      <div v-if="searchOpen" class="px-3 pb-2">
        <input
          v-model="keyword"
          class="h-8 w-full rounded-md border border-zinc-300 px-2.5 text-[13px] outline-none focus:border-zinc-500"
          placeholder="搜索知识库名称"
        />
      </div>

      <section class="px-3 pb-3">
        <div class="space-y-1">
          <button
            v-for="base in visibleBases"
            :key="base.id"
            class="base-row"
            :class="[
              currentKbId === base.id ? 'base-row-active' : '',
              draggingId === base.id ? 'base-row-dragging' : '',
            ]"
            :draggable="!keyword.trim()"
            @click="selectBase(base.id)"
            @dragstart="onDragStart(base)"
            @dragover.prevent
            @drop.prevent="onDrop(base)"
            @dragend="draggingId = null"
          >
            <span class="flex h-[22px] w-[22px] shrink-0 items-center justify-center">
              <NotebookGlyph :icon="base.icon" size="sm" />
            </span>
            <span class="truncate">{{ base.name }}</span>
          </button>
          <p v-if="keyword.trim() && !visibleBases.length" class="px-3 py-6 text-center text-[13px] text-zinc-300">
            没有匹配的知识库
          </p>
        </div>
      </section>
    </aside>

    <!-- Resizer 1: 列表 ↔ 详情 -->
    <div
      v-if="listVisible"
      class="side-panel-resizer"
      @mousedown.prevent="startResize('list', $event)"
    />

    <!-- 知识库详情 + Q&A 容器 -->
    <div ref="rightWrapper" class="flex min-w-0 flex-1">
      <!-- 知识库详情 - resizable -->
      <section
        ref="detailRef"
        :style="{ width: effectiveDetailWidth + 'px' }"
        class="flex shrink-0 flex-col border-r border-zinc-100 bg-white"
      >
        <header class="relative border-b border-zinc-100 px-4 pb-5" :class="!listVisible ? 'pt-14' : 'pt-8'">
          <button
            v-if="!listVisible"
            class="kb-icon absolute left-4 top-3"
            title="展开侧栏"
            @click="toggleList"
          >
            <PanelLeftOpen class="h-[18px] w-[18px]" />
          </button>
          <div ref="moreMenuRef" class="absolute right-4 top-3">
            <button class="kb-icon" title="更多操作" @click="toggleMoreMenu">
              <MoreHorizontal class="h-[18px] w-[18px]" />
            </button>
            <div v-if="showMoreMenu" class="base-menu">
              <button @click="openEdit"><PenLine class="h-4 w-4" />编辑</button>
              <button class="base-menu-delete" @click="removeBase"><Trash2 class="h-4 w-4" />删除</button>
            </div>
          </div>
          <div class="flex items-center gap-5">
            <div class="knowledge-cover">
              <NotebookGlyph :icon="activeBase?.icon ?? null" size="lg" />
            </div>
            <div class="min-w-0">
              <h1 class="truncate text-[24px] font-semibold text-zinc-800">{{ activeBase?.name || '未选择知识库' }}</h1>
              <p class="mt-3 text-[15px] text-zinc-400">{{ activeBase?.description || '个人知识库' }}</p>
            </div>
          </div>
        </header>

        <div class="flex items-center justify-between px-4 py-4">
          <div class="text-[15px] font-semibold text-zinc-800">
            内容<span class="text-zinc-800">({{ activeBase?.documentCount ?? 0 }})</span>
          </div>
          <div class="flex items-center gap-2 text-zinc-400">
            <button class="kb-mini-icon" title="搜索内容">
              <Search class="h-4 w-4" />
            </button>
            <button class="kb-mini-icon" title="排序">
              <ArrowDownUp class="h-4 w-4" />
            </button>
            <button class="kb-mini-icon" title="导入内容" @click="showImportHint = true">
              <FilePlus2 class="h-4 w-4" />
            </button>
          </div>
        </div>

        <div class="flex-1 overflow-y-auto px-3">
          <button
            v-for="item in documents"
            :key="item.id"
            class="content-row"
            @click="selectedDocument = item"
          >
            <FileText class="h-9 w-9 shrink-0 text-[#67b89e]" />
            <span class="min-w-0 flex-1 text-left">
              <span class="block truncate text-[15px] font-medium text-zinc-700">{{ item.fileName }}</span>
              <span class="mt-1 block text-[13px] text-zinc-400">{{ item.fileType.toUpperCase() }} · {{ formatFileSize(item.fileSize) }}</span>
            </span>
            <span class="rounded-full px-2 py-0.5 text-xs" :class="statusClass(item.chunkStatus)">
              {{ statusLabel(item.chunkStatus) }}
            </span>
          </button>

          <div class="py-8 text-center text-sm text-zinc-300">
            {{ emptyHint }}
          </div>
        </div>
      </section>

      <!-- Resizer 2: 详情 ↔ Q&A -->
      <div class="side-panel-resizer" @mousedown.prevent="startResize('detail', $event)" />

      <!-- Q&A 问答区 -->
      <main class="relative flex flex-1 flex-col bg-[#fdfdfc]" :style="{ minWidth: qaMinWidth }">
      <header class="flex h-14 items-center justify-end gap-3 px-5 text-zinc-500">
        <button class="kb-icon" title="新建内容">
          <FilePlus2 class="h-[18px] w-[18px]" />
        </button>
        <button class="kb-icon" title="历史记录">
          <Clock class="h-[18px] w-[18px]" />
        </button>
      </header>

      <section class="flex flex-1 flex-col items-center justify-center px-8 pb-28 text-center">
        <div class="mb-4 flex h-9 w-9 items-center justify-center rounded-md bg-[#e5f4ee] text-[#9ed9c4]">
          <MessageSquareMore class="h-5 w-5" />
        </div>
        <p class="text-[16px] text-zinc-400">
          {{ selectedDocument ? `基于「${selectedDocument.fileName}」提问` : '基于知识库问答' }}
        </p>
      </section>

      <div class="w-full shrink-0 px-8 pt-10 pb-2">
        <div class="mx-auto w-full max-w-[920px]">
          <div class="ask-box">
            <textarea
              v-model="ragQuestion"
              rows="2"
              class="ask-input"
              placeholder="基于知识库提问"
              @keydown.enter.exact.prevent="askQuestion"
            />
            <div class="flex items-center justify-between pt-2">
              <button class="ask-chip" title="选择模型">
                DS 快速
                <ChevronDown class="h-3 w-3" />
              </button>
              <div class="flex items-center gap-1">
                <button class="kb-icon" title="添加附件">
                  <Paperclip class="h-[18px] w-[18px]" />
                </button>
                <button
                  class="send-button"
                  :class="ragQuestion.trim() ? 'send-button-active' : ''"
                  :disabled="!ragQuestion.trim()"
                  title="发送"
                  @click="askQuestion"
                >
                  <Send class="h-4 w-4" />
                </button>
              </div>
            </div>
          </div>
          <div class="mt-3 text-center text-xs text-zinc-300">内容由AI生成仅供参考</div>
        </div>
      </div>
    </main>

    </div>

    <KnowledgeBaseCreateDialog
      v-model:visible="dialogVisible"
      :mode="editingBase ? 'edit' : 'create'"
      :initial="editingInitial"
      :validate="submitBase"
      @saved="onBaseSaved"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { storeToRefs } from 'pinia'
import {
  ArrowDownUp,
  ChevronDown,
  Clock,
  FilePlus2,
  FileText,
  MessageSquareMore,
  MoreHorizontal,
  PanelLeftClose,
  PanelLeftOpen,
  Paperclip,
  PenLine,
  Plus,
  Search,
  Send,
  Trash2,
} from 'lucide-vue-next'
import KnowledgeBaseCreateDialog from './knowledge/KnowledgeBaseCreateDialog.vue'
import NotebookGlyph from './notebook/NotebookGlyph.vue'
import { useConfirm } from '@/composables/useConfirm'
import { useDropdown } from '@/composables/useDropdown'
import { useToast } from '@/composables/useToast'
import { useKnowledgeStore } from '@/stores/knowledgeStore'
import { formatFileSize } from '@/utils/format'
import type { Id } from '@/types/common'
import type { DocumentStatus, KnowledgeBase, KnowledgeBasePayload, KnowledgeDocument } from '@/types/knowledge'

type ResizeTarget = 'list' | 'detail'

const kbStore = useKnowledgeStore()
const { knowledgeBases, currentKbId, documents } = storeToRefs(kbStore)
const toast = useToast()
const { confirm } = useConfirm()

const selectedDocument = ref<KnowledgeDocument | null>(null)
const ragQuestion = ref('')
const showImportHint = ref(false)
const moreMenuRef = ref<HTMLElement | null>(null)
const { isOpen: showMoreMenu, toggle: toggleMoreMenu, close: closeMoreMenu } = useDropdown(moreMenuRef)

const dialogVisible = ref(false)
const editingBase = ref<KnowledgeBase | null>(null)
const keyword = ref('')
const searchOpen = ref(false)
const draggingId = ref<Id | null>(null)

const activeBase = computed(() => knowledgeBases.value.find((item) => item.id === currentKbId.value) ?? null)

/** 搜索只过滤名称，且不改变后端顺序；有搜索词时禁用拖拽 */
const visibleBases = computed(() => {
  const kw = keyword.value.trim().toLowerCase()
  if (!kw) return knowledgeBases.value
  return knowledgeBases.value.filter((item) => item.name.toLowerCase().includes(kw))
})

const editingInitial = computed<KnowledgeBasePayload | null>(() => {
  if (!editingBase.value) return null
  return {
    name: editingBase.value.name,
    icon: editingBase.value.icon ?? '📚',
    description: editingBase.value.description ?? '',
  }
})

const emptyHint = computed(() => {
  if (showImportHint.value) {
    return '支持 Markdown、PDF 等资料导入'
  }
  if (!activeBase.value) {
    return '先在左侧创建或选择一个知识库'
  }
  if (!documents.value.length) {
    return '还没有文档'
  }
  return '没有更多内容了'
})

onMounted(async () => {
  // 窗口本来就窄时先收起列表，把空间让给问答区；展开按钮仍在右上角
  if (window.innerWidth < 1100) {
    listVisible.value = false
  }
  window.addEventListener('resize', onViewportResize)
  await kbStore.fetchKnowledgeBases()
  if (currentKbId.value == null && knowledgeBases.value.length) {
    currentKbId.value = knowledgeBases.value[0].id
  }
})

onBeforeUnmount(() => {
  window.removeEventListener('resize', onViewportResize)
})

// --- 推拉 & 折叠 ---
const LIST_MIN = 180
const LIST_MAX = 320
const DETAIL_MIN = 320
const DETAIL_MAX = 480

const listRef = ref(null)
const detailRef = ref(null)
const rightWrapper = ref(null)

const listVisible = ref(true)
const listWidth = ref(320)
const detailWidth = ref(480)

// 窗口变窄时压缩两侧面板，保证右侧问答区不被挤成一条缝
const viewportWidth = ref(typeof window === 'undefined' ? 1440 : window.innerWidth)
const compact = computed(() => viewportWidth.value < 1280)
const effectiveListWidth = computed(() => (compact.value ? Math.min(listWidth.value, 220) : listWidth.value))
const effectiveDetailWidth = computed(() => (compact.value ? Math.min(detailWidth.value, 340) : detailWidth.value))
const qaMinWidth = computed(() => (compact.value ? '300px' : '360px'))

function onViewportResize(): void {
  viewportWidth.value = window.innerWidth
}

function toggleList() {
  listVisible.value = !listVisible.value
}

function startResize(type: ResizeTarget, event: MouseEvent) {
  const startX = event.clientX
  const startList = listWidth.value
  const startDetail = detailWidth.value
  document.documentElement.style.cursor = 'col-resize'
  document.documentElement.style.userSelect = 'none'

  function onMove(e: MouseEvent) {
    const dx = e.clientX - startX

    if (type === 'list') {
      // === Resizer1: 列表 ↔ (详情+Q&A) ===
      let newList = startList + dx
      newList = Math.max(LIST_MIN, Math.min(newList, LIST_MAX))

      // 折叠触发：拖到最小值后再左拖 LIST_MIN/2
      if (dx < 0 && newList === LIST_MIN) {
        const overshoot = Math.abs(startList + dx - LIST_MIN)
        if (overshoot >= LIST_MIN / 2) {
          listVisible.value = false
          window.removeEventListener('mousemove', onMove)
          window.removeEventListener('mouseup', stopResize)
          resetCursor()
          return
        }
      }

      listWidth.value = newList
      // detail 不变（在 rightWrapper 内固定宽度，Q&A 自适应）

    } else if (type === 'detail') {
      // === Resizer2: 详情 ↔ Q&A（两阶段联动） ===
      if (dx >= 0) {
        // ---- 向右拖动 ----
        // Phase 1: 详情增长到 DETAIL_MAX
        let newDetail = startDetail + dx
        if (newDetail <= DETAIL_MAX) {
          newDetail = Math.max(DETAIL_MIN, newDetail)
          listWidth.value = startList
        } else if (listVisible.value) {
          // Phase 2: 详情到顶 + 列表可见 → 联动增长列表
          newDetail = DETAIL_MAX
          const remainDx = dx - (DETAIL_MAX - startDetail)
          let newList = startList + remainDx
          newList = Math.max(LIST_MIN, Math.min(newList, LIST_MAX))
          listWidth.value = newList
        } else {
          newDetail = DETAIL_MAX
        }
        detailWidth.value = newDetail

      } else {
        // ---- 向左拖动 ----
        // Phase 1: 详情缩小到 DETAIL_MIN
        let newDetail = startDetail + dx
        if (newDetail >= DETAIL_MIN) {
          newDetail = Math.min(DETAIL_MAX, Math.max(DETAIL_MIN, newDetail))
          listWidth.value = startList
        } else if (listVisible.value) {
          // Phase 2: 详情到底 + 列表可见 → 联动缩小列表
          newDetail = DETAIL_MIN
          const remainDx = dx + (startDetail - DETAIL_MIN)
          let newList = startList + remainDx
          newList = Math.max(LIST_MIN, Math.min(newList, LIST_MAX))
          listWidth.value = newList
        } else {
          newDetail = DETAIL_MIN
        }
        detailWidth.value = newDetail
      }
    }
  }

  function resetCursor() {
    document.documentElement.style.cursor = ''
    document.documentElement.style.userSelect = ''
  }

  function stopResize() {
    window.removeEventListener('mousemove', onMove)
    window.removeEventListener('mouseup', stopResize)
    resetCursor()
  }

  window.addEventListener('mousemove', onMove)
  window.addEventListener('mouseup', stopResize)
}

const STATUS_LABELS: Record<DocumentStatus, string> = {
  pending: '待处理',
  processing: '解析中',
  done: '完成',
  failed: '失败',
}

function statusLabel(status: DocumentStatus): string {
  return STATUS_LABELS[status] ?? status
}

function statusClass(status: DocumentStatus): string {
  if (status === 'done') return 'bg-[#e8f6ef] text-[#3f8d69]'
  if (status === 'failed') return 'bg-red-50 text-red-500'
  return 'bg-zinc-100 text-zinc-400'
}

function selectBase(id: Id): void {
  kbStore.selectKnowledgeBase(id)
  selectedDocument.value = null
  showImportHint.value = false
  closeMoreMenu()
}

function openCreate(): void {
  editingBase.value = null
  dialogVisible.value = true
}

function openEdit(): void {
  closeMoreMenu()
  if (!activeBase.value) return
  editingBase.value = activeBase.value
  dialogVisible.value = true
}

async function submitBase(payload: KnowledgeBasePayload): Promise<string | null> {
  const editing = editingBase.value
  if (editing) {
    const ok = await kbStore.updateKnowledgeBase(editing.id, payload)
    return ok ? null : (kbStore.errorCode === 4007 ? '已存在同名知识库' : '保存失败，请重试')
  }
  const base = await kbStore.createKnowledgeBase(payload)
  if (!base) {
    return kbStore.errorCode === 4007 ? '已存在同名知识库' : '创建失败，请重试'
  }
  currentKbId.value = base.id
  selectedDocument.value = null
  return null
}

function onBaseSaved(): void {
  toast.success(editingBase.value ? '知识库已保存' : '知识库已创建')
  editingBase.value = null
}

function onDragStart(base: KnowledgeBase): void {
  if (keyword.value.trim()) return
  draggingId.value = base.id
}

function onDrop(target: KnowledgeBase): void {
  const sourceId = draggingId.value
  draggingId.value = null
  if (sourceId == null || sourceId === target.id || keyword.value.trim()) return

  const ids = knowledgeBases.value.map((item) => item.id)
  const from = ids.findIndex((id) => String(id) === String(sourceId))
  const to = ids.findIndex((id) => String(id) === String(target.id))
  if (from === -1 || to === -1) return

  const [moved] = ids.splice(from, 1)
  ids.splice(to, 0, moved)
  void kbStore.reorderKnowledgeBases(ids).then((ok) => {
    if (ok) toast.success('排序已保存')
    else toast.error('排序保存失败')
  })
}

async function removeBase(): Promise<void> {
  closeMoreMenu()
  const base = activeBase.value
  if (!base) return

  const confirmed = await confirm({
    title: '删除知识库',
    message: `确定删除「${base.name}」吗？`,
    confirmText: '删除',
    danger: true,
  })
  if (!confirmed) return

  if (await kbStore.deleteKnowledgeBase(base.id)) {
    toast.success('知识库已删除')
    currentKbId.value = knowledgeBases.value[0]?.id ?? null
    return
  }

  if (kbStore.errorCode === 4006) {
    const force = await confirm({
      title: '知识库非空',
      message: '里面还有文档，删除后文档与知识块会一并清除，且不可恢复。',
      confirmText: '一并删除',
      danger: true,
      severe: true,
    })
    if (force && await kbStore.deleteKnowledgeBase(base.id, true)) {
      toast.success('知识库已删除')
      currentKbId.value = knowledgeBases.value[0]?.id ?? null
    }
    return
  }
  toast.error('删除知识库失败')
}

function askQuestion(): void {
  if (!ragQuestion.value.trim()) return
  toast.info('知识库问答将在检索接入后可用')
}
</script>

<style scoped>
.kb-icon,
.kb-mini-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 6px;
  color: #71717a;
  transition: background-color 0.18s ease, color 0.18s ease;
}

.base-row-dragging {
  opacity: 0.45;
}

.base-menu {
  position: absolute;
  z-index: 30;
  top: 36px;
  right: 0;
  width: 140px;
  overflow: hidden;
  border: 1px solid #e7e7e7;
  border-radius: 9px;
  background: #ffffff;
  padding: 4px;
  box-shadow: 0 10px 26px rgba(24, 24, 27, 0.14);
}

.base-menu button {
  display: flex;
  width: 100%;
  align-items: center;
  gap: 8px;
  border-radius: 5px;
  padding: 8px 9px;
  text-align: left;
  font-size: 13px;
  color: #3f3f46;
}

.base-menu button:hover {
  background: #f4f4f5;
}

.base-menu-delete {
  color: #dc2626;
}

.base-menu-delete:hover {
  background: #fef2f2;
}

.kb-icon {
  height: 32px;
  width: 32px;
}

.kb-mini-icon {
  height: 28px;
  width: 28px;
}

.kb-icon:hover,
.kb-mini-icon:hover {
  background: #f4f4f5;
  color: #27272a;
}

.group-title {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 6px 8px 8px;
  font-size: 16px;
  color: #52525b;
}

.base-row,
.group-row {
  display: flex;
  height: 40px;
  width: 100%;
  align-items: center;
  gap: 10px;
  border-radius: 7px;
  padding: 0 12px;
  text-align: left;
  font-size: 16px;
  color: #3f3f46;
  transition: background-color 0.18s ease;
}

.base-row:hover,
.group-row:hover,
.base-row-active {
  background: #e9f5ef;
}

.knowledge-cover {
  display: flex;
  height: 88px;
  width: 88px;
  align-items: center;
  justify-content: center;
  border-radius: 12px;
  border: 4px solid #ecfaf5;
  background: linear-gradient(180deg, #8ddac4 0%, #7ccfb8 100%);
}

.content-row {
  display: flex;
  width: 100%;
  align-items: center;
  gap: 13px;
  border-radius: 8px;
  padding: 10px 10px;
  transition: background-color 0.18s ease;
}

.content-row:hover {
  background: #f7fbf9;
}

.ask-box {
  border: 1px solid #e3e3e3;
  border-radius: 23px;
  background: #fff;
  box-shadow: 0 14px 34px rgba(30, 41, 36, 0.08);
  padding: 14px 16px 12px;
}

.ask-input {
  min-height: 54px;
  width: 100%;
  resize: none;
  border: 0;
  background: transparent;
  color: #3f3f46;
  font-size: 18px;
  line-height: 28px;
  outline: none;
}

.ask-input::placeholder {
  color: #c7c7c7;
}

.ask-chip {
  display: inline-flex;
  height: 34px;
  align-items: center;
  gap: 6px;
  border-radius: 999px;
  border: 1px solid #ededed;
  background: #fafafa;
  padding: 0 13px;
  font-size: 15px;
  color: #3f3f46;
}

.send-button {
  display: inline-flex;
  height: 34px;
  width: 34px;
  align-items: center;
  justify-content: center;
  border-radius: 999px;
  background: #d4d4d8;
  color: white;
  transition: background-color 0.18s ease;
}

.send-button-active {
  background: #2f8c6b;
}

/* --- 推拉 resizer（与 Notebook.vue 一致） --- */
.side-panel-resizer {
  width: 4px;
  cursor: col-resize;
  flex-shrink: 0;
  position: relative;
  z-index: 10;
  background: transparent;
  transition: background 0.2s ease;
}
.side-panel-resizer::after {
  content: '';
  position: absolute;
  left: -3px;
  right: -3px;
  top: 0;
  bottom: 0;
}
.side-panel-resizer:hover,
.side-panel-resizer:active {
  background: #2f8c6b;
}
</style>
