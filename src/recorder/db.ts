// On-device store. Audio is written here chunk by chunk while recording: nothing depends on the network.
import { openDB, type DBSchema, type IDBPDatabase } from 'idb'

export type LocalState = 'recording' | 'saved' | 'uploading' | 'transcribing' | 'done' | 'failed'
export interface LocalPart { idx: number; offsetMs: number; durationMs: number; size: number; uploaded?: boolean }
export interface LocalRecording {
  id: string
  ownerId: string
  groupId: string | null
  subjectId: string | null
  title: string
  language: 'auto' | 'ar' | 'en'
  recordedAt: string
  durationMs: number
  sizeBytes: number
  mimeType: string
  permissionAt: string          // the student's declaration that the lecturer agreed
  cloudConsentAt: string | null // without it nothing is ever uploaded
  state: LocalState
  error?: string | null
  parts: LocalPart[]
}
interface Chunk { recordingId: string; part: number; seq: number; ms: number; data: ArrayBuffer }

interface Schema extends DBSchema {
  recordings: { key: string; value: LocalRecording; indexes: { owner: string } }
  chunks: { key: [string, number, number]; value: Chunk }
}

let handle: Promise<IDBPDatabase<Schema>> | null = null
const db = () => (handle ??= openDB<Schema>('madar', 1, {
  upgrade(d) {
    d.createObjectStore('recordings', { keyPath: 'id' }).createIndex('owner', 'ownerId')
    d.createObjectStore('chunks', { keyPath: ['recordingId', 'part', 'seq'] })
  },
}))

const listeners = new Set<() => void>()
export const onLocalChange = (fn: () => void) => { listeners.add(fn); return () => void listeners.delete(fn) }
const changed = () => listeners.forEach((fn) => fn())

export async function saveRecording(r: LocalRecording) { await (await db()).put('recordings', r); changed() }
export async function getRecording(id: string) { return (await db()).get('recordings', id) }
export async function listRecordings(ownerId: string) {
  const all = await (await db()).getAllFromIndex('recordings', 'owner', ownerId)
  return all.sort((a, b) => b.recordedAt.localeCompare(a.recordedAt))
}
export async function patchRecording(id: string, patch: Partial<LocalRecording>) {
  const tx = (await db()).transaction('recordings', 'readwrite')
  const current = await tx.store.get(id)
  if (current) await tx.store.put({ ...current, ...patch })
  await tx.done
  changed()
}

export async function addChunk(recordingId: string, part: number, seq: number, ms: number, data: ArrayBuffer) {
  await (await db()).put('chunks', { recordingId, part, seq, ms, data })
}
const chunkRange = (id: string, part?: number) =>
  part === undefined ? IDBKeyRange.bound([id], [id, []]) : IDBKeyRange.bound([id, part], [id, part, []])

/** Chunks of one MediaRecorder run concatenate back into one playable file. */
export async function partBlob(id: string, part: number, type: string): Promise<Blob | null> {
  const chunks = await (await db()).getAll('chunks', chunkRange(id, part))
  return chunks.length ? new Blob(chunks.map((c) => c.data), { type }) : null
}

/** Rebuilds the part list from what actually reached the disk (after a crash or a closed tab). */
export async function recoverRecording(id: string) {
  const rec = await getRecording(id)
  if (!rec || rec.state !== 'recording') return
  const chunks = await (await db()).getAll('chunks', chunkRange(id))
  if (!chunks.length) return deleteLocal(id)
  const parts: LocalPart[] = []
  let offset = 0
  for (const idx of [...new Set(chunks.map((c) => c.part))].sort((a, b) => a - b)) {
    const mine = chunks.filter((c) => c.part === idx)
    const durationMs = Math.max(...mine.map((c) => c.ms))
    parts.push({ idx, offsetMs: offset, durationMs, size: mine.reduce((n, c) => n + c.data.byteLength, 0) })
    offset += durationMs
  }
  await saveRecording({ ...rec, state: 'saved', parts, durationMs: offset, sizeBytes: parts.reduce((n, p) => n + p.size, 0) })
}

export async function deleteLocal(id: string) {
  const d = await db()
  await d.delete('chunks', chunkRange(id))
  await d.delete('recordings', id)
  changed()
}
