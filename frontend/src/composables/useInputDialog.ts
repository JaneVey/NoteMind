import { ref } from 'vue'

export interface InputDialogOptions {
  title: string
  placeholder?: string
  initialValue?: string
  multiline?: boolean
  allowEmpty?: boolean
  confirmText?: string
  /**
   * 提交前的校验。返回错误文案时弹窗保持打开并在原地显示，
   * 返回 null 表示通过。可以在这里直接执行带副作用的操作（例如创建）。
   */
  validate?: (value: string) => string | null | Promise<string | null>
}

interface InputDialogState extends InputDialogOptions {
  resolve: (value: string | null) => void
}

/** 模块级状态，全局单例；与 useConfirm / useAuthDialog 一致 */
const state = ref<InputDialogState | null>(null)

export function useInputDialog() {
  /** @returns 用户输入的文本；点取消或遮罩返回 null */
  function open(options: InputDialogOptions): Promise<string | null> {
    return new Promise<string | null>((resolve) => {
      state.value = { ...options, resolve }
    })
  }

  function settle(value: string | null): void {
    state.value?.resolve(value)
    state.value = null
  }

  return { state, open, settle }
}
