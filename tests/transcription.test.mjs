import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createTranscriber, parseResponse, ProviderError } from '../supabase/functions/_shared/transcription.ts'

const env = (o) => (n) => o[n]
const opts = { filename: '0.webm', language: 'auto', offsetMs: 600000, durationMs: 1000 }

test('without a key there is no transcriber (no fake success)', () => {
  assert.equal(createTranscriber(env({})), null)
})

test('timestamps are shifted by the part offset and low confidence is flagged', () => {
  const r = parseResponse({ language: 'arabic', segments: [
    { start: 1, end: 2, text: ' أهلا ', avg_logprob: -0.2 }, { start: 2, end: 3, text: 'مبهم', avg_logprob: -1.4 }, { start: 3, end: 4, text: '  ' },
  ] }, 600000, 1000)
  assert.deepEqual(r.segments.map((s) => [s.start_ms, s.text, s.unclear]), [[601000, 'أهلا', false], [602000, 'مبهم', true]])
})

test('provider errors are classified for the queue', async () => {
  const make = (status, headers) => createTranscriber(env({ GROQ_API_KEY: 'k' }), async () => new Response('x', { status, headers }))
  const grab = (t) => t.transcribe(new Blob(['a']), opts).then(() => assert.fail(), (e) => e)
  const limited = await grab(make(429, { 'retry-after': '42' }))
  assert.ok(limited instanceof ProviderError && limited.retryAfter === 42 && !limited.permanent)
  assert.equal((await grab(make(413))).permanent, true)
  assert.equal((await grab(make(503))).permanent, false)
})

test('request goes to the configured provider with auto language left unset', async () => {
  let seen
  const t = createTranscriber(env({ GROQ_API_KEY: 'k' }), async (url, init) => { seen = { url, form: init.body }; return Response.json({ segments: [] }) })
  await t.transcribe(new Blob(['a']), opts)
  assert.match(seen.url, /groq\.com.*audio\/transcriptions/)
  assert.equal(seen.form.get('model'), 'whisper-large-v3')
  assert.equal(seen.form.get('language'), null)
})
