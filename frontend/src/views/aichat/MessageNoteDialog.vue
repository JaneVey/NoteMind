<template>
  <Teleport to="body">
    <div class="note-dialog-backdrop" @click.self="emit('close')">
      <section class="note-dialog" role="dialog" aria-modal="true">
        <header class="note-dialog-header">
          <h2>记笔记</h2>
          <button title="关闭" @click="emit('close')"><X class="h-5 w-5" /></button>
        </header>

        <template v-if="!previewNote">
          <div class="note-dialog-body">
            <button class="note-row note-row-new" :disabled="busy || !notebooks.length" @click="createNew">
              <SquarePen class="h-4 w-4" />
              <span>{{ busy ? '处理中…' : '新建笔记' }}</span>
            </button>

            <button
              v-for="note in recentNotes"
              :key="note.id"
              class="note-row"
              :disabled="busy"
              @click="appendTo(note)"
            >
              <FileText class="h-4 w-4" />
              <span class="truncate">{{ note.title }}</span>
            </button>

            <p v-if="!recentNotes.length" class="note-dialog-hint">还没有笔记，直接新建一篇。</p>
            <p v-if="errorMessage" class="note-dialog-error">{{ errorMessage }}</p>
          </div>
        </template>

        <template v-else>
          <div class="note-preview">
            <div class="note-preview-head">
              <strong>{{ previewNote.title }}</strong>
              <span>{{ wordCount }} 字</span>
            </div>
            <div class="note-preview-body scrollbar-thin" v-html="previewHtml" />
          </div>
          <footer class="note-dialog-footer">
            <button class="note-dialog-secondary" @click="emit('close')">完成</button>
            <button class="note-dialog-primary" @click="openInNotebook">在笔记中打开</button>
          </footer>
        </template>
      </section>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { FileText, SquarePen, X } from 'lucide-vue-next'
import { createNote, getNote, getRecentNotes, updateNote } from '@/api/note'
import { getNotebooks } from '@/api/notebook'
import { ApiError } from '@/api/request'
import { useToast } from '@/composables/useToast'
import { renderMarkdown } from '@/utils/markdown'
import type { Note, NoteListItem, Notebook } from '@/types/note'

const props = defineProps<{
  /** 要写入笔记的回答（Markdown 原文） */
  content: string
}>()

const emit = defineEmits<{
  close: []
}>()

const router = useRouter()
const toast = useToast()
const recentNotes = ref<NoteListItem[]>([])
const notebooks = ref<Notebook[]>([])
const previewNote = ref<Note | null>(null)
const busy = ref(false)
const errorMessage = ref('')

const previewHtml = computed(() => (previewNote.value ? renderMarkdown(previewNote.value.contentMd) : ''))
const wordCount = computed(() => (previewNote.value ? previewNote.value.contentMd.length : 0))

onMounted(async () => {
  try {
    const [notes, books] = await Promise.all([getRecentNotes(6), getNotebooks()])
    recentNotes.value = notes
    notebooks.value = books
  } catch (error) {
    console.error('加载笔记列表失败', error)
    errorMessage.value = '加载笔记失败，请重试'
  }
})

async function appendTo(note: NoteListItem): Promise<void> {
  busy.value = true
  errorMessage.value = ''
  try {
    const current = await getNote(note.id)
    const merged = current.contentMd ? `${current.contentMd}\n\n${props.content}` : props.content
    previewNote.value = await updateNote(note.id, { contentMd: merged })
    toast.success(`已写入《${previewNote.value.title}》`)
  } catch (error) {
    console.error('写入笔记失败', error)
    errorMessage.value = '写入笔记失败，请重试'
    toast.error('写入笔记失败，请重试')
  } finally {
    busy.value = false
  }
}

async function createNew(): Promise<void> {
  const notebookId = notebooks.value[0]?.id
  if (notebookId == null) {
    errorMessage.value = '请先创建笔记本'
    return
  }
  busy.value = true
  errorMessage.value = ''
  try {
    let title = buildTitle()
    let created = false
    for (let attempt = 2; attempt <= 20 && !created; attempt += 1) {
      try {
        previewNote.value = await createNote({
          notebookId,
          title,
          contentMd: props.content,
        })
        created = true
      } catch (error) {
        // 同一分钟创建多篇时标题会撞车，依次追加序号
        if (!(error instanceof ApiError) || error.code !== 3007) throw error
        title = `${buildTitle()} (${attempt})`
      }
    }
    if (!created) throw new Error('无法生成唯一标题')
    toast.success('已新建笔记')
  } catch (error) {
    console.error('新建笔记失败', error)
    errorMessage.value = '新建笔记失败，请重试'
    toast.error('新建笔记失败，请重试')
  } finally {
    busy.value = false
  }
}

/** 浏览器里不能像桌面端那样另开窗口，跳转到笔记模块并定位到这篇笔记 */
function openInNotebook(): void {
  if (!previewNote.value) return
  const noteId = previewNote.value.id
  emit('close')
  void router.push({ path: '/notebook', query: { noteId: String(noteId) } })
}

function buildTitle(): string {
  const now = new Date()
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `AI 回答 ${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}`
}
</script>

<style scoped>
.note-dialog-backdrop {
  position: fixed;
  z-index: 220;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(0, 0, 0, 0.34);
  padding: 24px;
  backdrop-filter: blur(2px);
}

.note-dialog {
  display: flex;
  width: min(100%, 560px);
  max-height: min(80vh, 720px);
  flex-direction: column;
  overflow: hidden;
  border-radius: 18px;
  background: #ffffff;
  box-shadow: 0 22px 60px rgba(0, 0, 0, 0.23);
}

.note-dialog-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  border-bottom: 1px solid #efefef;
  padding: 14px 16px;
}

.note-dialog-header h2 {
  font-size: 15px;
  font-weight: 600;
  color: #27272a;
}

.note-dialog-header button {
  display: inline-flex;
  height: 30px;
  width: 30px;
  align-items: center;
  justify-content: center;
  border-radius: 6px;
  color: #a1a1aa;
}

.note-dialog-header button:hover {
  background: #f4f4f5;
  color: #52525b;
}

.note-dialog-body {
  min-height: 0;
  overflow-y: auto;
  padding: 8px;
}

.note-row {
  display: flex;
  width: 100%;
  align-items: center;
  gap: 10px;
  border-radius: 8px;
  padding: 10px 12px;
  text-align: left;
  font-size: 14px;
  color: #3f3f46;
}

.note-row:hover:not(:disabled) {
  background: #f5f5f4;
}

.note-row:disabled {
  opacity: 0.6;
}

.note-row-new {
  color: #247456;
  font-weight: 500;
}

.note-dialog-hint {
  padding: 10px 12px;
  color: #a1a1aa;
  font-size: 13px;
}

.note-dialog-error {
  padding: 6px 12px;
  color: #dc2626;
  font-size: 13px;
}

.note-preview {
  display: flex;
  min-height: 0;
  flex: 1;
  flex-direction: column;
}

.note-preview-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  border-bottom: 1px solid #f1f1f1;
  padding: 12px 16px;
  color: #3f3f46;
}

.note-preview-head span {
  color: #a1a1aa;
  font-size: 12px;
}

.note-preview-body {
  min-height: 0;
  flex: 1;
  overflow-y: auto;
  padding: 16px;
  color: #3f3f46;
  font-size: 14px;
  line-height: 1.8;
}

.note-preview-body :deep(p) { margin: 0 0 10px; }
.note-preview-body :deep(h1), .note-preview-body :deep(h2), .note-preview-body :deep(h3) { margin: 16px 0 8px; font-weight: 700; color: #27272a; font-size: 1.05em; }
.note-preview-body :deep(ul), .note-preview-body :deep(ol) { margin: 0 0 10px; padding-left: 22px; }
.note-preview-body :deep(code) { border-radius: 4px; background: #f2f2f1; padding: 1px 4px; font-size: 0.9em; }
.note-preview-body :deep(pre) { overflow-x: auto; margin: 0 0 12px; border-radius: 8px; background: #f6f6f5; padding: 12px 14px; }
.note-preview-body :deep(blockquote) { margin: 0 0 10px; border-left: 3px solid #d4d4d8; padding-left: 12px; color: #71717a; }

.note-dialog-footer {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  border-top: 1px solid #efefef;
  padding: 12px 16px;
}

.note-dialog-secondary,
.note-dialog-primary {
  height: 34px;
  border-radius: 8px;
  padding: 0 16px;
  font-size: 13px;
}

.note-dialog-secondary {
  border: 1px solid #e4e4e7;
  color: #52525b;
}

.note-dialog-secondary:hover {
  background: #f4f4f5;
}

.note-dialog-primary {
  background: #2f8c6b;
  color: #ffffff;
}

.note-dialog-primary:hover {
  background: #27785c;
}
</style>
