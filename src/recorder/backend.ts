// Supabase implementation of the sync Backend.
import { invoke, must, supabase } from '../lib/supabase'
import type { Backend } from './sync'

const duplicate = (e: { message: string; code?: string; statusCode?: string }) =>
  e.code === '23505' || e.statusCode === '409' || /already exists|duplicate/i.test(e.message)

export const backend: Backend = {
  async createRecording(r) {
    const { error } = await supabase.from('lecture_recordings').insert({
      id: r.id, group_id: r.groupId, subject_id: r.subjectId, title: r.title, recorded_at: r.recordedAt,
      duration_ms: r.durationMs, size_bytes: r.sizeBytes, mime_type: r.mimeType, language: r.language,
      doctor_permission_at: r.permissionAt, cloud_consent_at: r.cloudConsentAt,
    })
    if (!error) return
    if (!duplicate(error)) throw new Error(error.message)
    await must(supabase.from('lecture_recordings').update({ cloud_consent_at: r.cloudConsentAt, audio_deleted_at: null }).eq('id', r.id))
  },
  async uploadPart(path, blob, type) {
    const { error } = await supabase.storage.from('recordings').upload(path, blob, { contentType: type })
    if (error && !duplicate(error as never)) throw new Error(error.message)
  },
  async addPart(recordingId, part, path) {
    const { error } = await supabase.from('recording_parts').insert({
      recording_id: recordingId, idx: part.idx, storage_path: path, offset_ms: part.offsetMs, duration_ms: part.durationMs, size_bytes: part.size,
    })
    if (error && !duplicate(error)) throw new Error(error.message)
  },
  async enqueue(recordingId) {
    await must(supabase.rpc('enqueue_transcription', { p_recording: recordingId }))
  },
  async process(recordingId) {
    const code = await invoke('transcribe', { recording_id: recordingId })
    if (code === 'not_configured' || code === 'not_deployed') return 'not_configured'
    if (code) throw new Error(code)
    return 'ok'
  },
  async status(ids) {
    return (await must(supabase.from('lecture_recordings').select('id, status').in('id', ids))) as Awaited<ReturnType<Backend['status']>>
  },
}
