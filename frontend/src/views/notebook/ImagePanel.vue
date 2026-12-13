<template>
  <div class="image-panel">
    <label class="image-search">
      <Search class="h-3.5 w-3.5 shrink-0" />
      <input v-model="keyword" placeholder="搜索图片名" />
    </label>

    <p v-if="!filtered.length" class="image-empty">
      {{ images.length ? '没有匹配的图片' : '还没有图片，粘贴或拖入一张试试' }}
    </p>

    <div v-else class="image-grid">
      <figure
        v-for="image in filtered"
        :key="image.id"
        class="image-card"
        :title="`插入 ![[${image.name}]]`"
        @click="emit('insert', image.name)"
      >
        <img :src="image.url" :alt="image.name" loading="lazy" />
        <figcaption>{{ image.name }}</figcaption>
        <div class="image-actions" @click.stop>
          <button title="重命名" @click="startRename(image)"><Pencil class="h-3.5 w-3.5" /></button>
          <button title="删除" @click="removeImage(image)"><Trash2 class="h-3.5 w-3.5" /></button>
        </div>
      </figure>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { Pencil, Search, Trash2 } from 'lucide-vue-next'
import type { NoteImage } from '@/api/image'
import { useConfirm } from '@/composables/useConfirm'
import { useInputDialog } from '@/composables/useInputDialog'
import { useToast } from '@/composables/useToast'
import { useImageStore } from '@/stores/imageStore'

/**
 * 侧栏的图片资产面板。
 *
 * <p>它解决的是「名字从哪来」：点缩略图把 `![[名字]]` 插到当前笔记，
 * 右键区可以改名和删除。改名会同步改掉各篇笔记里的引用，所以上抛 `renamed`
 * 让容器决定要不要重载当前笔记。
 */
const emit = defineEmits<{
  insert: [name: string]
  /** 改名成功：旧名、新名，容器据此同步当前笔记里的引用 */
  renamed: [from: string, to: string]
}>()

const store = useImageStore()
const toast = useToast()
const { confirm } = useConfirm()
const { open } = useInputDialog()
const keyword = ref('')

const images = computed(() => store.images)
const filtered = computed(() => {
  const text = keyword.value.trim().toLowerCase()
  if (!text) return images.value
  return images.value.filter((image) => image.name.toLowerCase().includes(text))
})

onMounted(() => {
  void store.ensureLoaded()
})

async function startRename(image: NoteImage): Promise<void> {
  const next = await open({
    title: '重命名图片',
    placeholder: '新的图片名',
    initialValue: image.name,
  })
  if (!next) return
  const name = next.trim()
  if (!name || name === image.name) return

  const updated = await store.rename(image.id, name)
  if (!updated) {
    toast.error('重命名失败，可能存在同名图片')
    return
  }
  toast.success('图片已重命名')
  emit('renamed', image.name, updated.name)
}

async function removeImage(image: NoteImage): Promise<void> {
  const references = await store.referenceCount(image.id)
  const ok = await confirm({
    title: '删除图片',
    message: references > 0
      ? `有 ${references} 篇笔记引用了「${image.name}」，删除后这些引用会显示为「找不到」。`
      : `确定删除「${image.name}」吗？`,
    confirmText: '删除',
    danger: true,
  })
  if (!ok) return

  if (await store.remove(image.id)) toast.success('图片已删除')
  else toast.error('删除失败')
}
</script>

<style scoped>
.image-panel { display: flex; flex-direction: column; gap: 12px; }
.image-search {
  display: flex;
  align-items: center;
  gap: 6px;
  border-radius: 8px;
  background: #f1f1ef;
  padding: 6px 10px;
  color: #a1a1aa;
}
.image-search input {
  width: 100%;
  border: 0;
  background: transparent;
  outline: none;
  font-size: 13px;
  color: #27272a;
}
.image-empty { padding: 26px 4px; color: #a1a1aa; font-size: 13px; text-align: center; }
.image-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
.image-card {
  position: relative;
  cursor: pointer;
  border-radius: 10px;
  background: #f7f7f6;
  padding: 6px;
  transition: background-color .15s ease;
}
.image-card:hover { background: #f0f0ee; }
.image-card img {
  display: block;
  width: 100%;
  height: 96px;
  border-radius: 6px;
  background: #ececea;
  object-fit: cover;
}
.image-card figcaption {
  margin-top: 6px;
  overflow: hidden;
  color: #52525b;
  font-size: 11.5px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.image-actions { position: absolute; top: 6px; right: 6px; display: none; gap: 4px; }
.image-card:hover .image-actions { display: flex; }
.image-actions button {
  display: inline-flex;
  height: 22px;
  width: 22px;
  align-items: center;
  justify-content: center;
  border-radius: 5px;
  background: rgba(255, 255, 255, .92);
  color: #3f3f46;
  box-shadow: 0 1px 4px rgba(24, 24, 27, .12);
}
.image-actions button:hover { background: #ffffff; color: #247456; }
</style>
