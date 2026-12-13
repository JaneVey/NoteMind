import { computed, ref } from 'vue'
import { defineStore } from 'pinia'
import {
  countImageReferences,
  deleteNoteImage,
  listNoteImages,
  renameNoteImage,
  uploadNoteImage,
  type NoteImage,
} from '@/api/image'
import { setImageResolver } from '@/utils/markdown'

/** 名字里可能带前缀（`文件夹/图片.png`），按最后一段匹配 */
function lastSegment(name: string): string {
  return name.split('/').filter(Boolean).pop() ?? name
}

/**
 * 笔记图片资产。
 *
 * <p>正文里的 `![[名字]]` 能不能渲染出图片，取决于这里有没有这张图，
 * 所以列表同时承担三件事：渲染解析、面板展示、粘贴判重。
 *
 * <p>渲染层通过 {@link setImageResolver} 注入的闭包取地址，
 * 不直接 import 本 store —— `utils/markdown` 是纯函数模块，不该依赖状态层。
 */
export const useImageStore = defineStore('noteImage', () => {
  const images = ref<NoteImage[]>([])
  const loaded = ref(false)
  const loading = ref(false)
  /** 清单每次变化都自增，编辑器与阅读视图监听它重渲染 */
  const version = ref(0)

  const byName = computed(() => {
    const map = new Map<string, string>()
    for (const image of images.value) map.set(image.name, image.url)
    return map
  })

  /** 把「名字 → 地址」的查询注册给渲染层；重复注册只是换一个等价闭包 */
  function installResolver(): void {
    setImageResolver((name) => byName.value.get(lastSegment(name)) ?? null)
  }
  installResolver()

  function touch(): void {
    version.value += 1
  }

  function upsert(image: NoteImage): void {
    const index = images.value.findIndex((item) => item.id === image.id)
    if (index >= 0) images.value.splice(index, 1, image)
    else images.value.unshift(image)
    touch()
  }

  async function refresh(): Promise<boolean> {
    try {
      images.value = await listNoteImages()
      loaded.value = true
      touch()
      return true
    } catch {
      // 失败不回填 loaded，下次进笔记会再试
      return false
    }
  }

  /** 首次使用时拉一次清单；并发调用只发一次请求 */
  async function ensureLoaded(): Promise<void> {
    // 组件挂载时顺手补注册：开发期渲染模块被热更新后，解析器会丢
    installResolver()
    if (loaded.value || loading.value) return
    loading.value = true
    try {
      await refresh()
    } finally {
      loading.value = false
    }
  }

  function findByName(name: string): NoteImage | undefined {
    const key = lastSegment(name)
    return images.value.find((item) => item.name === key)
  }

  function findByHash(hash: string): NoteImage | undefined {
    return images.value.find((item) => item.hash === hash)
  }

  /** 上传；内容与已有图片相同时后端会直接返回那条记录，不会重复存 */
  async function upload(file: File, name?: string): Promise<NoteImage | null> {
    try {
      const image = await uploadNoteImage(file, name)
      upsert(image)
      return image
    } catch {
      return null
    }
  }

  async function rename(id: number, name: string): Promise<NoteImage | null> {
    try {
      const image = await renameNoteImage(id, name)
      upsert(image)
      return image
    } catch {
      return null
    }
  }

  async function remove(id: number): Promise<boolean> {
    try {
      await deleteNoteImage(id)
      const index = images.value.findIndex((item) => item.id === id)
      if (index >= 0) images.value.splice(index, 1)
      touch()
      return true
    } catch {
      return false
    }
  }

  async function referenceCount(id: number): Promise<number> {
    try {
      return await countImageReferences(id)
    } catch {
      return 0
    }
  }

  return {
    images,
    loaded,
    loading,
    version,
    ensureLoaded,
    refresh,
    findByName,
    findByHash,
    upload,
    rename,
    remove,
    referenceCount,
  }
})
