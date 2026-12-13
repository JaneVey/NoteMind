import request from './request'

export type UploadScope = 'notebook-icon' | 'avatar'

export interface UploadResult {
  url: string
}

/** 通用图片上传（笔记本图标、头像）。笔记图片走 `api/image.ts`，需要同时建资产记录 */
export function uploadImage(file: File, scope: UploadScope = 'notebook-icon'): Promise<UploadResult> {
  const form = new FormData()
  form.append('file', file)
  return request.post('/files/images', form, { params: { scope } })
}
