// Client-side upload checks (type by extension and content, size). The buckets enforce type and size again.
import { supabase, must } from './supabase'

export const TYPES: Record<string, { mime: string; magic?: number[] }> = {
  pdf: { mime: 'application/pdf', magic: [0x25, 0x50, 0x44, 0x46] },
  docx: { mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', magic: [0x50, 0x4b] },
  pptx: { mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', magic: [0x50, 0x4b] },
  png: { mime: 'image/png', magic: [0x89, 0x50, 0x4e, 0x47] },
  jpg: { mime: 'image/jpeg', magic: [0xff, 0xd8, 0xff] },
  jpeg: { mime: 'image/jpeg', magic: [0xff, 0xd8, 0xff] },
  webp: { mime: 'image/webp', magic: [0x52, 0x49, 0x46, 0x46] },
  txt: { mime: 'text/plain' },
}
export const MAX_MATERIAL = 20 * 1048576
export const MAX_CHAT = 10 * 1048576
export const MAX_AVATAR = 2 * 1048576

export async function checkFile(file: File, max: number, allowed = Object.keys(TYPES)) {
  const ext = file.name.split('.').pop()!.toLowerCase()
  const type = TYPES[ext]
  if (!type || !allowed.includes(ext)) throw new Error(`نوع الملف غير مدعوم / Unsupported file type (${allowed.join(', ')})`)
  if (!file.size || file.size > max) throw new Error(`حجم الملف يجب ألا يتجاوز / Max file size ${max / 1048576} MB`)
  const head = new Uint8Array(await file.slice(0, 4096).arrayBuffer())
  const ok = type.magic ? type.magic.every((b, i) => head[i] === b) : !head.includes(0)
  if (!ok) throw new Error('محتوى الملف لا يطابق امتداده / File content does not match its extension')
  return { ext, mime: type.mime }
}

/** Storage keys are random: original (often Arabic) names are kept in the database only. */
export async function putFile(bucket: string, folder: string, file: File, info: { ext: string; mime: string }) {
  const path = `${folder}/${crypto.randomUUID()}.${info.ext}`
  await must(supabase.storage.from(bucket).upload(path, file, { contentType: info.mime }))
  return path
}

export async function uploadAvatar(userId: string, file: File, previous: string | null) {
  const info = await checkFile(file, MAX_AVATAR, ['png', 'jpg', 'jpeg', 'webp'])
  const path = await putFile('avatars', userId, file, info)
  if (previous) await supabase.storage.from('avatars').remove([previous])
  return path
}
