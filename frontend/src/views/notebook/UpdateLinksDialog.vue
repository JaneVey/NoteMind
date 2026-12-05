<template>
  <div class="link-dialog-backdrop" @click.self="emit('decide', 'skip')">
    <section class="link-dialog" role="dialog" aria-modal="true">
      <button class="link-dialog-close" title="关闭" @click="emit('decide', 'skip')">
        <X class="h-5 w-5" />
      </button>
      <h2>更新链接</h2>
      <p>是否需要更新与此文件相关联的内部链接？</p>
      <p class="link-dialog-impact">这将影响 {{ sourceCount }} 篇笔记中的 {{ linkCount }} 条链接。</p>
      <footer class="link-dialog-actions">
        <button class="link-dialog-primary" @click="emit('decide', 'always')">总是更新</button>
        <button @click="emit('decide', 'once')">仅此一次</button>
        <button @click="emit('decide', 'skip')">不做更新</button>
      </footer>
    </section>
  </div>
</template>

<script setup lang="ts">
import { X } from 'lucide-vue-next'

defineProps<{
  sourceCount: number
  linkCount: number
}>()

const emit = defineEmits<{
  decide: [decision: 'always' | 'once' | 'skip']
}>()
</script>

<style scoped>
.link-dialog-backdrop {
  position: fixed;
  z-index: 260;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(24, 24, 27, 0.28);
  padding: 24px;
}

.link-dialog {
  position: relative;
  width: min(100%, 470px);
  border-radius: 16px;
  background: #ffffff;
  padding: 22px 24px 18px;
  box-shadow: 0 24px 64px rgba(24, 24, 27, 0.22);
}

.link-dialog-close {
  position: absolute;
  top: 12px;
  right: 12px;
  display: inline-flex;
  height: 30px;
  width: 30px;
  align-items: center;
  justify-content: center;
  border-radius: 6px;
  color: #a1a1aa;
}

.link-dialog-close:hover {
  background: #f4f4f5;
  color: #52525b;
}

.link-dialog h2 {
  font-size: 17px;
  font-weight: 700;
  color: #27272a;
}

.link-dialog p {
  margin-top: 14px;
  color: #3f3f46;
  font-size: 14px;
  line-height: 1.7;
}

.link-dialog-impact {
  color: #71717a !important;
}

.link-dialog-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 22px;
}

.link-dialog-actions button {
  height: 34px;
  border: 1px solid #e4e4e7;
  border-radius: 7px;
  padding: 0 14px;
  font-size: 13px;
  color: #3f3f46;
}

.link-dialog-actions button:hover {
  background: #f4f4f5;
}

.link-dialog-actions .link-dialog-primary {
  border-color: #2f8c6b;
  background: #2f8c6b;
  color: #ffffff;
}

.link-dialog-actions .link-dialog-primary:hover {
  background: #27785c;
}
</style>
