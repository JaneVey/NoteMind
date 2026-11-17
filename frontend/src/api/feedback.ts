import request from './request'
import type { Id } from '@/types/common'

/** 与后端 FeedbackCategory 枚举一一对应 */
export type FeedbackCategory =
  | 'HARMFUL'
  | 'FALSE_INFO'
  | 'FACT_ERROR'
  | 'MISUNDERSTOOD'
  | 'SHALLOW'
  | 'UNHELPFUL'
  | 'OUTDATED_SOURCE'
  | 'OTHER'

/** 选项顺序即界面顺序：先安全/事实类，再质量类，最后其他 */
export const FEEDBACK_OPTIONS: ReadonlyArray<{ value: FeedbackCategory; label: string }> = [
  { value: 'HARMFUL', label: '有害/不安全' },
  { value: 'FALSE_INFO', label: '虚假信息' },
  { value: 'FACT_ERROR', label: '事实错误' },
  { value: 'MISUNDERSTOOD', label: '指令理解有误' },
  { value: 'SHALLOW', label: '缺乏专业深度' },
  { value: 'UNHELPFUL', label: '没有帮助' },
  { value: 'OUTDATED_SOURCE', label: '信源过时' },
  { value: 'OTHER', label: '其他' },
]

export interface CreateFeedbackRequest {
  /** 被反馈对象类型，如 ai_message */
  targetType: string
  targetId?: Id
  category: FeedbackCategory
  content?: string
}

export function createFeedback(data: CreateFeedbackRequest): Promise<void> {
  return request.post('/feedback', data)
}
