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
            <label
              class="kb-mini-icon"
              :class="activeBase ? '' : 'pointer-events-none opacity-40'"
              :title="activeBase ? '上传文档' : '先选择一个知识库'"
            >
              <FilePlus2 class="h-4 w-4" />
              <input
                type="file"
                accept=".pdf,.docx,.md,.markdown,.txt"
                class="hidden"
                :disabled="uploading || !activeBase"
                @change="onFileSelected"
              />
            </label>
            <div ref="docMenuRef" class="relative">
              <button class="kb-mini-icon" title="文档操作" @click="toggleDocMenu">
                <MoreHorizontal class="h-4 w-4" />
              </button>
              <div v-if="showDocMenu" class="doc-menu">
                <button :disabled="!selectedDocument" @click="editTags">
                  <Tag class="h-4 w-4" />编辑标签
                </button>
                <button :disabled="!selectedDocument" @click="renameDocument">
                  <PenLine class="h-4 w-4" />重命名
                </button>
                <button :disabled="!selectedDocument" @click="openMove">
                  <MoveRight class="h-4 w-4" />移动到
                </button>
                <button
                  v-if="selectedDocument?.chunkStatus === 'failed'"
                  @click="retryFromMenu"
                >
                  <RefreshCw class="h-4 w-4" />重新解析
                </button>
                <button class="doc-menu-danger" :disabled="!selectedDocument" @click="removeSelectedDocument">
                  <Trash2 class="h-4 w-4" />删除
                </button>
              </div>
            </div>
          </div>
        </div>

        <div class="flex-1 overflow-y-auto px-3">
          <div
            v-for="item in documents"
            :key="item.id"
            class="doc-row"
            :class="{ 'is-selected': isSelected(item) }"
            @click="selectDocument(item)"
          >
            <div class="doc-thumb" :class="item.excerpt ? '' : 'doc-thumb-empty'">
              <span v-if="item.excerpt" class="doc-thumb-text">{{ item.excerpt }}</span>
              <FileText v-else class="h-5 w-5 text-[#67b89e]" />
            </div>

            <div class="min-w-0 flex-1">
              <div class="flex min-w-0 items-center gap-2">
                <span class="doc-name">{{ item.fileName }}</span>
                <span v-if="item.chunkStatus === 'failed'" class="doc-failed">解析失败</span>
              </div>
              <div class="doc-meta">
                <span>{{ item.fileType.toUpperCase() }}</span>
                <span class="doc-sep">|</span>
                <span>{{ formatMessageTime(item.createdAt) }}</span>
                <template v-if="tagList(item).length">
                  <span class="doc-sep">|</span>
                  <span class="doc-tags">
                    <Tag class="h-3 w-3" />
                    <span v-for="tag in tagList(item)" :key="tag" class="doc-tag">{{ tag }}</span>
                  </span>
                </template>
                <span v-if="statusVisible(item)" class="doc-status" :class="statusClass(item.chunkStatus)">
                  {{ statusLabel(item.chunkStatus) }}
                </span>
              </div>
            </div>

            <input
              type="checkbox"
              class="doc-checkbox"
              :checked="isSelected(item)"
              @click.stop="selectDocument(item)"
            />
          </div>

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

    <DuplicateDocumentDialog
      :visible="duplicatePending !== null"
      :file-name="duplicatePending?.fileName ?? ''"
      @close="duplicatePending = null"
      @keep="resolveDuplicate('keep')"
      @replace="resolveDuplicate('replace')"
    />

    <MoveDocumentDialog
      :visible="moveTarget !== null"
      :file-name="moveTarget?.fileName ?? ''"
      :current-base-id="currentKbId ?? ''"
      @close="moveTarget = null"
      @moved="onMoved"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { storeToRefs } from 'pinia'
import {
  ArrowDownUp,
  ChevronDown,
  Clock,
  FilePlus2,
  FileText,
  MessageSquareMore,
  MoreHorizontal,
  MoveRight,
  PanelLeftClose,
  PanelLeftOpen,
  Paperclip,
  PenLine,
  Plus,
  RefreshCw,
  Search,
  Send,
  Tag,
  Trash2,
} from 'lucide-vue-next'
import KnowledgeBaseCreateDialog from './knowledge/KnowledgeBaseCreateDialog.vue'
import DuplicateDocumentDialog from './knowledge/DuplicateDocumentDialog.vue'
import MoveDocumentDialog from './knowledge/MoveDocumentDialog.vue'
import NotebookGlyph from './notebook/NotebookGlyph.vue'
import { useConfirm } from '@/composables/useConfirm'
import { useDropdown } from '@/composables/useDropdown'
import { useInputDialog } from '@/composables/useInputDialog'
import { useToast } from '@/composables/useToast'
import { useKnowledgeStore } from '@/stores/knowledgeStore'
import { formatMessageTime } from '@/utils/format'
import type { Id } from '@/types/common'
import type { DocumentStatus, KnowledgeBase, KnowledgeBasePayload, KnowledgeDocument } from '@/types/knowledge'

type ResizeTarget = 'list' | 'detail'

const kbStore = useKnowledgeStore()
const { knowledgeBases, currentKbId, documents } = storeToRefs(kbStore)
const toast = useToast()
const { confirm } = useConfirm()

const selectedDocument = ref<KnowledgeDocument | null>(null)
const ragQuestion = ref('')

const moreMenuRef = ref<HTMLElement | null>(null)
const { isOpen: showMoreMenu, toggle: toggleMoreMenu, close: closeMoreMenu } = useDropdown(moreMenuRef)

const inputDialog = useInputDialog()
const docMenuRef = ref<HTMLElement | null>(null)
const { isOpen: showDocMenu, toggle: toggleDocMenu, close: closeDocMenu } = useDropdown(docMenuRef)
const duplicatePending = ref<{ file: File; fileName: string } | null>(null)
const moveTarget = ref<KnowledgeDocument | null>(null)
/** 刚解析完的文档：状态标签再停留 3 秒后消失 */
const justFinished = ref<Set<string>>(new Set())
const lastStatus = new Map<string, string>()

const dialogVisible = ref(false)
const editingBase = ref<KnowledgeBase | null>(null)
const keyword = ref('')
const searchOpen = ref(false)
const draggingId = ref<Id | null>(null)
const uploading = ref(false)
let pollTimer: number | null = null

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
  if (!activeBase.value) {
    return '先在左侧创建或选择一个知识库'
  }
  if (!documents.value.length) {
    return '支持 PDF / Word / Markdown / 纯文本，点右上角上传'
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
  if (knowledgeBases.value.length) {
    await selectBase(knowledgeBases.value[0].id)
  }
})

onBeforeUnmount(() => {
  window.removeEventListener('resize', onViewportResize)
  stopPolling()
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
  closeMoreMenu()
  void kbStore.fetchDocuments(id).then(startPollingIfNeeded)
}

async function onFileSelected(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  if (currentKbId.value == null) {
    toast.error('先选择一个知识库')
    return
  }
  await uploadWithStrategy(file, 'reject')
}

async function uploadWithStrategy(file: File, strategy: 'reject' | 'keep' | 'replace'): Promise<void> {
  const kbId = currentKbId.value
  if (kbId == null || uploading.value) return

  uploading.value = true
  try {
    const document = await kbStore.uploadDocument(kbId, file, strategy)
    if (!document) {
      if (kbStore.errorCode === 4008 && strategy === 'reject') {
        // 交给用户决定：保留全部 / 替换 / 取消
        duplicatePending.value = { file, fileName: file.name }
        return
      }
      toast.error(kbStore.errorCode === 4005
        ? '仅支持 PDF / Word / Markdown / 纯文本'
        : '上传失败，请重试')
      return
    }
    toast.success('已上传，正在解析')
    startPollingIfNeeded()
    void kbStore.fetchKnowledgeBases()
  } finally {
    uploading.value = false
  }
}

function resolveDuplicate(strategy: 'keep' | 'replace'): void {
  const pending = duplicatePending.value
  duplicatePending.value = null
  if (pending) {
    void uploadWithStrategy(pending.file, strategy)
  }
}

function selectDocument(document: KnowledgeDocument): void {
  selectedDocument.value = isSelected(document) ? null : document
}

function isSelected(document: KnowledgeDocument): boolean {
  return selectedDocument.value != null
    && String(selectedDocument.value.id) === String(document.id)
}

function tagList(document: KnowledgeDocument): string[] {
  return (document.tags ?? '')
    .split(',')
    .map((tag) => tag.trim())
    .filter((tag) => tag.length > 0)
}

function statusVisible(document: KnowledgeDocument): boolean {
  return document.chunkStatus === 'pending'
    || document.chunkStatus === 'processing'
    || justFinished.value.has(String(document.id))
}

watch(
  () => kbStore.documents.map((item) => `${item.id}:${item.chunkStatus}`).join('|'),
  () => {
    for (const document of kbStore.documents) {
      const key = String(document.id)
      const previous = lastStatus.get(key)
      if (document.chunkStatus === 'done' && previous && previous !== 'done') {
        const next = new Set(justFinished.value)
        next.add(key)
        justFinished.value = next
        window.setTimeout(() => {
          const later = new Set(justFinished.value)
          later.delete(key)
          justFinished.value = later
        }, 3000)
      }
      lastStatus.set(key, document.chunkStatus)
    }
  },
)

async function editTags(): Promise<void> {
  const document = selectedDocument.value
  if (!document) return
  closeDocMenu()
  const initial = tagList(document).join(', ')
  const value = await inputDialog.open({
    title: '编辑标签',
    placeholder: '多个标签用逗号分隔，例如：面试, Java',
    initialValue: initial,
    allowEmpty: true,
    validate: async (text) => {
      const ok = await kbStore.updateDocument(document.id, { tags: text })
      return ok ? null : '保存失败，请重试'
    },
  })
  if (value !== null) {
    toast.success('标签已保存')
  }
}

async function renameDocument(): Promise<void> {
  const document = selectedDocument.value
  if (!document) return
  closeDocMenu()
  const value = await inputDialog.open({
    title: '重命名',
    placeholder: '文件名',
    initialValue: document.fileName,
    validate: async (name) => {
      const ok = await kbStore.updateDocument(document.id, { fileName: name })
      return ok ? null : (kbStore.errorCode === 4008 ? '该知识库下已存在同名文件' : '重命名失败，请重试')
    },
  })
  if (value !== null) {
    toast.success('文件已重命名')
  }
}

function openMove(): void {
  closeDocMenu()
  if (selectedDocument.value) {
    moveTarget.value = selectedDocument.value
  }
}

async function onMoved(targetBaseId: Id): Promise<void> {
  const document = moveTarget.value
  moveTarget.value = null
  if (!document) return

  if (!await kbStore.updateDocument(document.id, { knowledgeBaseId: targetBaseId })) {
    toast.error(kbStore.errorCode === 4008 ? '目标知识库下已存在同名文件' : '移动失败')
    return
  }
  toast.success('文档已移动')
  selectedDocument.value = null
  if (currentKbId.value != null) {
    await kbStore.fetchDocuments(currentKbId.value)
  }
  void kbStore.fetchKnowledgeBases()
}

function retryFromMenu(): void {
  const document = selectedDocument.value
  closeDocMenu()
  if (document) void retryDocument(document)
}

function removeSelectedDocument(): void {
  const document = selectedDocument.value
  closeDocMenu()
  if (document) void removeDocument(document)
}

/** 有文档在 pending / processing 时每 2 秒刷新一次，全部结束就停 */
function startPollingIfNeeded(): void {
  stopPolling()
  if (!hasPendingDocument()) return
  pollTimer = window.setInterval(async () => {
    const kbId = currentKbId.value
    if (kbId == null) {
      stopPolling()
      return
    }
    await kbStore.fetchDocuments(kbId)
    if (!hasPendingDocument()) {
      stopPolling()
      void kbStore.fetchKnowledgeBases()
    }
  }, 2000)
}

function hasPendingDocument(): boolean {
  return kbStore.documents.some(
    (item) => item.chunkStatus === 'pending' || item.chunkStatus === 'processing',
  )
}

function stopPolling(): void {
  if (pollTimer !== null) {
    window.clearInterval(pollTimer)
    pollTimer = null
  }
}

async function retryDocument(document: KnowledgeDocument): Promise<void> {
  if (await kbStore.reparseDocument(document.id)) {
    toast.success('已重新开始解析')
    startPollingIfNeeded()
  } else {
    toast.error('重新解析失败')
  }
}

async function removeDocument(document: KnowledgeDocument): Promise<void> {
  const confirmed = await confirm({
    title: '删除文档',
    message: `确定删除「${document.fileName}」吗？已切分的知识块会一并清除。`,
    confirmText: '删除',
    danger: true,
  })
  if (!confirmed) return

  if (!await kbStore.deleteDocument(document.id)) {
    toast.error('删除文档失败')
    return
  }
  toast.success('文档已删除')
  if (selectedDocument.value?.id === document.id) {
    selectedDocument.value = null
  }
  void kbStore.fetchKnowledgeBases()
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

.doc-row {
  display: flex;
  align-items: center;
  gap: 10px;
  border-radius: 8px;
  padding: 8px 10px;
  cursor: pointer;
  transition: background-color 0.16s ease;
}

.doc-row:hover {
  background: #f6f6f5;
}

.doc-row.is-selected {
  background: #e8f5ee;
}

.doc-thumb {
  display: flex;
  height: 46px;
  width: 36px;
  flex: 0 0 auto;
  align-items: flex-start;
  justify-content: flex-start;
  overflow: hidden;
  border: 1px solid #ececec;
  border-radius: 4px;
  background: #ffffff;
  padding: 3px;
}

.doc-thumb-empty {
  align-items: center;
  justify-content: center;
}

.doc-thumb-text {
  display: block;
  width: 100%;
  overflow: hidden;
  color: #b4b4b4;
  font-size: 6px;
  line-height: 7px;
  word-break: break-all;
}

.doc-name {
  overflow: hidden;
  max-width: 220px;
  font-size: 14px;
  font-weight: 500;
  color: #3f3f46;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.doc-failed {
  flex: 0 0 auto;
  color: #dc2626;
  font-size: 12px;
}

.doc-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 5px;
  margin-top: 3px;
  color: #a1a1aa;
  font-size: 12px;
}

.doc-sep {
  color: #d4d4d8;
}

.doc-tags {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
}

.doc-tag {
  border-radius: 4px;
  background: #f0f4f2;
  padding: 0 5px;
  color: #4f7a68;
  font-size: 11px;
}

.doc-status {
  margin-left: 4px;
  border-radius: 999px;
  padding: 1px 8px;
  font-size: 11px;
}

.doc-checkbox {
  height: 15px;
  width: 15px;
  flex: 0 0 auto;
  accent-color: #2f8c6b;
  opacity: 0;
  cursor: pointer;
}

.doc-row:hover .doc-checkbox,
.doc-row.is-selected .doc-checkbox {
  opacity: 1;
}

.doc-menu {
  position: absolute;
  z-index: 30;
  top: 34px;
  right: 0;
  width: 140px;
  overflow: hidden;
  border: 1px solid #e7e7e7;
  border-radius: 9px;
  background: #ffffff;
  padding: 4px;
  box-shadow: 0 10px 26px rgba(24, 24, 27, 0.14);
}

.doc-menu button {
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

.doc-menu button:hover:not(:disabled) {
  background: #f4f4f5;
}

.doc-menu button:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

.doc-menu-danger {
  color: #dc2626;
}

.doc-menu-danger:hover:not(:disabled) {
  background: #fef2f2;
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
