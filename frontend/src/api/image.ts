import request from './request'

export interface NoteImage {
  id: number
  /** 正文里 `![[name]]` 用的名字 */
  name: string
  url: string
  /** 内容指纹，粘贴时用来判重 */
  hash: string
  size: number
  createdAt: string
}

export function listNoteImages(): Promise<NoteImage[]> {
  return request.get<NoteImage[]>('/note-images')
}

export function uploadNoteImage(file: File, name?: string): Promise<NoteImage> {
  const form = new FormData()
  form.append('file', file)
  const params: Record<string, string> = {}
  if (name) params.name = name
  return request.post<NoteImage>('/note-images', form, { params })
}

export function renameNoteImage(id: number, name: string): Promise<NoteImage> {
  return request.patch<NoteImage>(`/note-images/${id}`, { name })
}

export function deleteNoteImage(id: number): Promise<void> {
  return request.delete<void>(`/note-images/${id}`)
}

export function countImageReferences(id: number): Promise<number> {
  return request.get<number>(`/note-images/${id}/references`)
}
