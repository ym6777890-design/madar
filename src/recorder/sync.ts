// Upload and transcription sync. Every step is idempotent, so it is safe to retry after any failure.
// The audio on the device is never deleted here.
import { getRecording, listRecordings, partBlob, patchRecording, type LocalRecording } from './db'

export type ServerStatus = 'uploaded' | 'queued' | 'transcribing' | 'done' | 'failed'
export interface Backend {
  createRecording(r: LocalRecording): Promise<void>                      // ignores "already exists"
  uploadPart(path: string, blob: Blob, type: string): Promise<void>       // ignores "already exists"
  addPart(recordingId: string, part: LocalRecording['parts'][number], path: string): Promise<void>
  enqueue(recordingId: string): Promise<void>
  process(recordingId: string): Promise<'ok' | 'not_configured'>
  status(ids: string[]): Promise<{ id: string; status: ServerStatus }[]>
}

const EXT: Record<string, string> = { 'audio/webm': 'webm', 'audio/mp4': 'm4a', 'audio/ogg': 'ogg' }
export const partPath = (r: LocalRecording, idx: number) => `${r.ownerId}/${r.id}/${idx}.${EXT[r.mimeType] ?? 'webm'}`

const active = new Set<string>()

export async function syncRecording(backend: Backend, id: string): Promise<'ok' | 'not_configured' | 'skipped'> {
  if (active.has(id)) return 'skipped'
  active.add(id)
  try {
    const run = async () => {
      const rec = await getRecording(id)
      if (!rec || !rec.cloudConsentAt || rec.state === 'recording' || rec.state === 'done') return 'skipped' as const
      await patchRecording(id, { state: 'uploading', error: null })
      try {
        await backend.createRecording(rec)
        const parts = rec.parts.map((p) => ({ ...p }))
        for (const part of parts) {
          if (part.uploaded) continue
          const blob = await partBlob(id, part.idx, rec.mimeType)
          if (!blob) throw new Error('audio_missing')
          const path = partPath(rec, part.idx)
          await backend.uploadPart(path, blob, rec.mimeType)
          await backend.addPart(id, part, path)
          part.uploaded = true
          await patchRecording(id, { parts })
        }
        await backend.enqueue(id)
        await patchRecording(id, { state: 'transcribing' })
        return await backend.process(id)
      } catch (e) {
        // once enqueued the server owns retries; before that, mark failed so it is retried from here
        const now = await getRecording(id)
        const message = (e as { message?: string }).message ?? String(e)
        await patchRecording(id, now?.state === 'transcribing' ? { error: message } : { state: 'failed', error: message })
        return 'skipped' as const
      }
    }
    return typeof navigator !== 'undefined' && navigator.locks
      ? await navigator.locks.request(`madar-sync-${id}`, run)
      : await run()
  } finally {
    active.delete(id)
  }
}

export async function refreshStatuses(backend: Backend, ownerId: string) {
  const waiting = (await listRecordings(ownerId)).filter((r) => r.state === 'transcribing')
  if (!waiting.length) return
  for (const row of await backend.status(waiting.map((r) => r.id))) {
    if (row.status === 'done') await patchRecording(row.id, { state: 'done', error: null })
    else if (row.status === 'failed') await patchRecording(row.id, { state: 'failed', error: 'transcription_failed' })
  }
}

/** Automatic pass: runs on reconnect/startup when the student enabled automatic upload. */
export async function syncAll(backend: Backend, ownerId: string) {
  for (const r of await listRecordings(ownerId)) {
    const retryable = r.state === 'saved' || r.state === 'uploading' || (r.state === 'failed' && r.error !== 'transcription_failed')
    if (r.cloudConsentAt && retryable) await syncRecording(backend, r.id)
  }
  await refreshStatuses(backend, ownerId)
}
