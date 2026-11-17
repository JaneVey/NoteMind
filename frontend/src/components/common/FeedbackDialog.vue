<template>
  <Teleport to="body">
    <div class="feedback-backdrop" @click.self="emit('close')">
      <section class="feedback-dialog" role="dialog" aria-modal="true">
        <header class="feedback-header">
          <h2>{{ title }}</h2>
          <button title="关闭" @click="emit('close')"><X class="h-5 w-5" /></button>
        </header>

        <div class="feedback-body">
          <p class="feedback-label">{{ description }}</p>

          <div class="feedback-options">
            <button
              v-for="option in options"
              :key="option.value"
              class="feedback-chip"
              :class="{ 'is-active': selected === option.value }"
              @click="selected = option.value"
            >
              {{ option.label }}
            </button>
          </div>

          <textarea
            v-model="content"
            rows="4"
            maxlength="2000"
            class="feedback-textarea"
            placeholder="补充说明（选填）：具体哪里有问题、你期望的答案是什么？"
          />

          <p v-if="errorMessage" class="feedback-error">{{ errorMessage }}</p>
        </div>

        <footer class="feedback-footer">
          <button class="feedback-secondary" @click="emit('close')">取消</button>
          <button class="feedback-primary" :disabled="!selected || submitting" @click="submit">
            {{ submitting ? '提交中…' : '提交' }}
          </button>
        </footer>
      </section>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import { X } from 'lucide-vue-next'
import { createFeedback, FEEDBACK_OPTIONS, type FeedbackCategory } from '@/api/feedback'
import { useToast } from '@/composables/useToast'
import type { Id } from '@/types/common'

/**
 * 通用反馈弹窗。
 *
 * <p>不绑定具体业务：调用方给出 targetType 与 targetId 即可，
 * 以后笔记正文、知识库文档都能复用同一套界面与接口。
 */
const props = withDefaults(defineProps<{
  targetType: string
  targetId?: Id
  title?: string
  description?: string
}>(), {
  targetId: undefined,
  title: '反馈',
  description: '告诉我们这次回答哪里有问题，我们会据此改进。',
})

const emit = defineEmits<{
  close: []
  submitted: []
}>()

const options = FEEDBACK_OPTIONS
const toast = useToast()
const selected = ref<FeedbackCategory | null>(null)
const content = ref('')
const submitting = ref(false)
const errorMessage = ref('')

async function submit(): Promise<void> {
  if (!selected.value || submitting.value) return
  submitting.value = true
  errorMessage.value = ''
  try {
    await createFeedback({
      targetType: props.targetType,
      targetId: props.targetId,
      category: selected.value,
      content: content.value.trim() || undefined,
    })
    toast.success('反馈已提交，谢谢')
    emit('submitted')
    emit('close')
  } catch (error) {
    console.error('提交反馈失败', error)
    errorMessage.value = '提交失败，请稍后重试'
    toast.error('提交失败，请稍后重试')
  } finally {
    submitting.value = false
  }
}
</script>

<style scoped>
.feedback-backdrop {
  position: fixed;
  z-index: 230;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(0, 0, 0, 0.34);
  padding: 24px;
  backdrop-filter: blur(2px);
}

.feedback-dialog {
  display: flex;
  width: min(100%, 520px);
  flex-direction: column;
  overflow: hidden;
  border-radius: 18px;
  background: #ffffff;
  box-shadow: 0 22px 60px rgba(0, 0, 0, 0.23);
}

.feedback-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 16px 18px 6px;
}

.feedback-header h2 {
  font-size: 16px;
  font-weight: 700;
  color: #18181b;
}

.feedback-header button {
  display: inline-flex;
  height: 30px;
  width: 30px;
  align-items: center;
  justify-content: center;
  border-radius: 6px;
  color: #a1a1aa;
}

.feedback-header button:hover {
  background: #f4f4f5;
  color: #52525b;
}

.feedback-body {
  padding: 4px 18px 8px;
}

.feedback-label {
  color: #71717a;
  font-size: 13px;
  line-height: 1.6;
}

.feedback-options {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin: 12px 0 10px;
}

.feedback-chip {
  border: 1px solid #e4e4e7;
  border-radius: 999px;
  padding: 6px 14px;
  font-size: 13px;
  color: #52525b;
  transition: all 0.16s ease;
}

.feedback-chip:hover {
  border-color: #b7dccb;
  color: #247456;
}

.feedback-chip.is-active {
  border-color: #2f8c6b;
  background: #e8f5ee;
  color: #1f6f4f;
  font-weight: 600;
}

.feedback-textarea {
  width: 100%;
  resize: vertical;
  border: 1px solid #e4e4e7;
  border-radius: 10px;
  padding: 10px 12px;
  outline: none;
  color: #3f3f46;
  font-size: 13px;
  line-height: 1.7;
}

.feedback-textarea:focus {
  border-color: #8cc0a7;
}

.feedback-error {
  margin-top: 6px;
  color: #dc2626;
  font-size: 12px;
}

.feedback-footer {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  padding: 12px 18px 16px;
}

.feedback-secondary,
.feedback-primary {
  height: 36px;
  border-radius: 999px;
  padding: 0 20px;
  font-size: 13px;
}

.feedback-secondary {
  border: 1px solid #e4e4e7;
  color: #52525b;
}

.feedback-secondary:hover {
  background: #f4f4f5;
}

.feedback-primary {
  background: #2f8c6b;
  color: #ffffff;
}

.feedback-primary:hover:not(:disabled) {
  background: #27785c;
}

.feedback-primary:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
</style>
