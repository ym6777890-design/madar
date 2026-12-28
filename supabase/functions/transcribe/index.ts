import { admin, caller, env, json, serve } from '../_shared/http.ts'
import { createTranscriber, ProviderError } from '../_shared/transcription.ts'

// Two callers: a signed-in owner ({recording_id}) and pg_cron (x-cron-secret) for retries.
serve(async (req) => {
  const db = admin()
  const isCron = !!env('CRON_SECRET') && req.headers.get('x-cron-secret') === env('CRON_SECRET')
  let recordingId: string | null = null
  if (!isCron) {
    const user = await caller(req)
    if (!user) return json({ code: 'unauthorized' }, 401)
    recordingId = (await req.json().catch(() => ({}))).recording_id ?? null
    const { data } = await db.from('lecture_recordings').select('id').eq('id', recordingId).eq('owner_id', user.id).maybeSingle()
    if (!data) return json({ code: 'forbidden' }, 403)
  }

  const transcriber = createTranscriber(env)
  if (!transcriber) return json({ code: 'not_configured' }, 503) // jobs stay queued until a key exists

  const started = Date.now()
  let processed = 0
  while (Date.now() - started < 90_000) {
    const { data: jobs, error } = await db.rpc('claim_transcription_jobs', { p_recording: recordingId, p_limit: 1 })
    if (error) throw error
    const job = jobs?.[0]
    if (!job) break
    try {
      const [{ data: rec }, { data: part }] = await Promise.all([
        db.from('lecture_recordings').select('language, cloud_consent_at').eq('id', job.recording_id).single(),
        db.from('recording_parts').select('*').eq('recording_id', job.recording_id).eq('idx', job.part_idx).single(),
      ])
      if (!rec?.cloud_consent_at) throw new ProviderError('consent_withdrawn', true)
      const file = await db.storage.from('recordings').download(part!.storage_path)
      if (file.error) throw new ProviderError(`download: ${file.error.message}`)
      const result = await transcriber.transcribe(file.data, {
        filename: part!.storage_path.split('/').pop()!,
        language: rec.language, offsetMs: part!.offset_ms, durationMs: part!.duration_ms,
      })
      const done = await db.rpc('complete_transcription_job', {
        p_job: job.id, p_language: result.language, p_provider: transcriber.provider,
        p_model: transcriber.model, p_segments: result.segments,
      })
      if (done.error) throw done.error
      processed++
    } catch (e) {
      const p = e instanceof ProviderError ? e : new ProviderError(String((e as Error).message ?? e))
      console.error(job.id, p.message)
      await db.rpc('fail_transcription_job', { p_job: job.id, p_error: p.message, p_permanent: p.permanent, p_retry_after: p.retryAfter })
      if (p.retryAfter) break
    }
  }
  return json({ processed })
})
