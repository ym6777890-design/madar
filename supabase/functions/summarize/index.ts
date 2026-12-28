import { admin, caller, env, json, serve } from '../_shared/http.ts'
import { createSummarizer, SummaryError, type Kind } from '../_shared/summarize.ts'

const KINDS: Kind[] = ['summary', 'key_points', 'terms', 'questions', 'mcq', 'chapters']

serve(async (req) => {
  const user = await caller(req)
  if (!user) return json({ code: 'unauthorized' }, 401)
  const { recording_id, kind } = await req.json().catch(() => ({}))
  if (!KINDS.includes(kind)) return json({ code: 'bad_request' }, 400)

  const db = admin()
  const { data: rec } = await db.from('lecture_recordings').select('id, cloud_consent_at')
    .eq('id', recording_id).eq('owner_id', user.id).maybeSingle()
  if (!rec) return json({ code: 'forbidden' }, 403)
  if (!rec.cloud_consent_at) return json({ code: 'consent_required' }, 403)

  const summarizer = createSummarizer(env)
  if (!summarizer) return json({ code: 'not_configured' }, 503)

  const limit = await db.rpc('check_rate_limit', { uid: user.id, act: 'summarize', max_count: 30, window_seconds: 3600 })
  if (limit.error) return json({ code: 'rate_limit' }, 429)

  const { data: segments, error } = await db.from('transcript_segments').select('start_ms, text, unclear')
    .eq('recording_id', recording_id).order('start_ms').limit(10000)
  if (error) throw error
  if (!segments?.length) return json({ code: 'no_transcript' }, 409)
  const transcript = segments.map((s) => `[${s.start_ms}]${s.unclear ? ' [unclear]' : ''} ${s.text}`).join('\n')

  try {
    const items = await summarizer.run(kind, transcript)
    const saved = await db.from('ai_summaries').upsert(
      { recording_id, kind, content: { items }, provider: summarizer.provider, model: summarizer.model },
      { onConflict: 'recording_id,kind' })
    if (saved.error) throw saved.error
    return json({ ok: true })
  } catch (e) {
    if (e instanceof SummaryError) return json({ code: e.code }, e.code === 'rate_limit' ? 429 : 502)
    throw e
  }
})
