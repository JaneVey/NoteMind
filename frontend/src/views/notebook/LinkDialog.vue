<template>
  <Teleport to="body">
    <div class="link-dialog-backdrop" @click.self="emit('close')">
      <section class="link-dialog" role="dialog" aria-modal="true" aria-labelledby="link-dialog-title">
        <header class="link-dialog-header">
          <Link class="h-4 w-4" />
          <h2 id="link-dialog-title">插入链接</h2>
        </header>

        <label class="link-dialog-row">
          <span class="link-dialog-label">文字</span>
          <input v-model="text" class="link-dialog-input" placeholder="请输入文字" @keydown.enter="confirm" />
        </label>

        <label class="link-dialog-row">
          <span class="link-dialog-label">目标</span>
          <input
            v-model="target"
            class="link-dialog-input"
            placeholder="笔记名，或 http(s):// 开头的网址"
            @keydown.enter="confirm"
          />
        </label>

        <p class="link-dialog-hint">填笔记名会跳到对应笔记，不存在时自动新建；填网址则在浏览器中打开。</p>

        <footer class="link-dialog-footer">
          <button class="link-dialog-confirm" :disabled="!canConfirm" @click="confirm">确认</button>
        </footer>
      </section>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { Link } from 'lucide-vue-next'

const props = withDefaults(defineProps<{
  text?: string
  target?: string
}>(), {
  text: '',
  target: '',
})

const emit = defineEmits<{
  close: []
  confirm: [text: string, target: string]
}>()

const text = ref(props.text)
const target = ref(props.target)

const canConfirm = computed(() => Boolean(text.value.trim() && target.value.trim()))

function confirm(): void {
  if (!canConfirm.value) return
  emit('confirm', text.value.trim(), target.value.trim())
}
</script>

<style scoped>
.link-dialog-backdrop {
  position: fixed;
  z-index: 320;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(0, 0, 0, 0.18);
  padding: 20px;
}

.link-dialog {
  width: min(100%, 520px);
  border-radius: 18px;
  background: #ffffff;
  padding: 22px 24px 18px;
  box-shadow: 0 24px 60px rgba(24, 24, 27, 0.2);
}

.link-dialog-header {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 18px;
  color: #27272a;
}

.link-dialog-header h2 {
  margin: 0;
  font-size: 17px;
  font-weight: 700;
}

.link-dialog-row {
  display: flex;
  align-items: center;
  gap: 14px;
  margin-bottom: 12px;
}

.link-dialog-label {
  width: 44px;
  flex-shrink: 0;
  color: #3f3f46;
  font-size: 14px;
}

.link-dialog-input {
  min-width: 0;
  flex: 1;
  border: 0;
  border-radius: 8px;
  background: #f6f6f5;
  padding: 10px 12px;
  font-size: 14px;
  color: #27272a;
  outline: none;
}

.link-dialog-input:focus {
  box-shadow: 0 0 0 2px rgba(47, 140, 107, 0.25);
}

.link-dialog-hint {
  margin: 4px 0 0;
  color: #a1a1aa;
  font-size: 12px;
  line-height: 1.6;
}

.link-dialog-footer {
  display: flex;
  justify-content: flex-end;
  margin-top: 14px;
}

.link-dialog-confirm {
  height: 38px;
  border-radius: 8px;
  background: #27272a;
  padding: 0 22px;
  color: #ffffff;
  font-size: 14px;
}

.link-dialog-confirm:disabled {
  background: #d4d4d8;
  cursor: not-allowed;
}

.link-dialog-confirm:hover:not(:disabled) {
  background: #3f3f46;
}
</style>
