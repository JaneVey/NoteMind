import request from './request'

export type UploadScope = 'notebook-icon' | 'note-image' | 'avatar'

export interface UploadResult {
  url: string
}

export function uploadImage(
  file: File,
  scope: UploadScope = 'notebook-icon',
  name?: string,
): Promise<UploadResult> {
  const form = new FormData()
  form.append('file', file)
  const params: Record<string, string> = { scope }
  if (name) params.name = name
  return request.post('/files/images', form, { params })
}

let noteImageBasePromise: Promise<string> | null = null

/**
 * 当前用户笔记图片的目录前缀。
 *
 * <p>笔记里写的是 `![[文件名]]`，渲染时要把文件名拼成可访问地址，
 * 而 MinIO 的 endpoint/bucket 只有后端知道，所以由服务端给出前缀。
 * 只请求一次；失败后返回空串，`![[名字]]` 会按「找不到」处理。
 */
export function getNoteImageBase(): Promise<string> {
  noteImageBasePromise ??= request
    .get<{ base: string }>('/files/images/base', { params: { scope: 'note-image' } })
    .then((data) => data.base)
    .catch(() => '')
  return noteImageBasePromise
}
