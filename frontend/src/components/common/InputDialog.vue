<template>
  <div v-if="state" class="fixed inset-0 z-[300] flex items-center justify-center bg-black/20" @click.self="settle(null)">
    <div class="w-[380px] rounded-xl border border-zinc-200 bg-white p-5 shadow-2xl">
      <h3 class="mb-3 text-base font-semibold text-zinc-900">{{ state.title }}</h3>
      <textarea
        v-if="state.multiline"
        v-model="value"
        rows="4"
        class="w-full resize-none rounded-md border px-3 py-2 text-sm outline-none focus:border-zinc-500"
        :class="errorMessage ? 'border-red-400' : 'border-zinc-300'"
        :placeholder="state.placeholder"
        autofocus
        @keydown.ctrl.enter="submit"
        @keydown.esc="settle(null)"
      />
      <input
        v-else
        v-model="value"
        class="h-10 w-full rounded-md border px-3 text-sm outline-none focus:border-zinc-500"
        :class="errorMessage ? 'border-red-400' : 'border-zinc-300'"
        :placeholder="state.placeholder"
        autofocus
        @keydown.enter="submit"
        @keydown.esc="settle(null)"
      />
      <p v-if="errorMessage" class="mt-2 text-xs text-red-500">{{ errorMessage }}</p>
      <div class="mt-4 flex justify-end gap-2">
        <button class="h-9 rounded-md px-4 text-sm text-zinc-600 hover:bg-zinc-100" @click="settle(null)">取消</button>
        <button
          class="h-9 rounded-md bg-zinc-900 px-4 text-sm font-medium text-white hover:bg-zinc-800 disabled:opacity-40"
          :disabled="(!value.trim() && !state.allowEmpty) || validating"
          @click="submit"
        >{{ validating ? '处理中…' : (state.confirmText ?? '确定') }}</button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, watch } from 'vue'
import { useInputDialog } from '@/composables/useInputDialog'

const { state, settle } = useInputDialog()
const value = ref('')
const errorMessage = ref('')
const validating = ref(false)

watch(state, (next) => {
  value.value = next?.initialValue ?? ''
  errorMessage.value = ''
  validating.value = false
})

// 用户一改动输入，就清掉上一次的校验错误
watch(value, () => {
  if (errorMessage.value) errorMessage.value = ''
})

async function submit(): Promise<void> {
  if (!state.value || validating.value) return
  const trimmed = value.value.trim()
  if (!trimmed && !state.value.allowEmpty) return

  const validate = state.value.validate
  if (!validate) {
    settle(trimmed)
    return
  }

  validating.value = true
  errorMessage.value = ''
  try {
    const message = await validate(trimmed)
    if (message) {
      errorMessage.value = message
      return
    }
    settle(trimmed)
  } catch (error) {
    console.error('输入校验失败', error)
    errorMessage.value = '操作失败，请重试'
  } finally {
    validating.value = false
  }
}
</script>
