<template>
  <div v-if="visible" class="fixed inset-0 z-[320] flex items-center justify-center bg-black/25" @click.self="emit('close')">
    <div class="w-[400px] overflow-hidden rounded-xl border border-zinc-200 bg-white shadow-2xl">
      <div class="flex items-start gap-3 px-4 py-4">
        <span class="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-red-50 text-red-500">
          <AlertCircle class="h-4 w-4" />
        </span>
        <div class="min-w-0">
          <h2 class="text-[15px] font-semibold text-zinc-900">同名文件</h2>
          <p class="mt-1 text-[13px] text-zinc-500">此位置已存在以下文件，请选择操作</p>
          <p class="mt-2 flex items-center gap-2 truncate rounded-md bg-zinc-50 px-2.5 py-2 text-[13px] text-zinc-700">
            <FileText class="h-4 w-4 shrink-0 text-zinc-400" />
            <span class="truncate">{{ fileName }}</span>
          </p>
        </div>
      </div>
      <footer class="flex justify-end gap-2 border-t border-zinc-100 px-4 py-3">
        <button class="dlg-secondary" @click="emit('close')">取消</button>
        <button class="dlg-secondary" @click="emit('keep')">保留全部</button>
        <button class="dlg-primary" @click="emit('replace')">替换</button>
      </footer>
    </div>
  </div>
</template>

<script setup lang="ts">
import { AlertCircle, FileText } from 'lucide-vue-next'

defineProps<{
  visible: boolean
  fileName: string
}>()

const emit = defineEmits<{
  close: []
  keep: []
  replace: []
}>()
</script>

<style scoped>
.dlg-secondary { height: 34px; border-radius: 7px; padding: 0 14px; font-size: 13px; color: #3f3f46; }
.dlg-secondary:hover { background: #f4f4f5; }
.dlg-primary { height: 34px; border-radius: 7px; background: #18181b; padding: 0 16px; font-size: 13px; font-weight: 500; color: #fff; }
.dlg-primary:hover { background: #27272a; }
</style>
