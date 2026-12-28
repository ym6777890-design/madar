// Transcription Service: the only place that knows about speech-to-text vendors.
// Change vendor with TRANSCRIPTION_PROVIDER / TRANSCRIPTION_MODEL secrets; add one by adding a preset or a new Transcriber.
export interface Segment { start_ms: number; end_ms: number; text: string; unclear: boolean }
export interface Transcription { language: string | null; segments: Segment[] }
export interface Transcriber {
  provider: string
  model: string
  transcribe(audio: Blob, opts: { filename: string; language: 'auto' | 'ar' | 'en'; offsetMs: number; durationMs: number }): Promise<Transcription>
}

export class ProviderError extends Error {
  permanent: boolean
  retryAfter: number | null
  constructor(message: string, permanent = false, retryAfter: number | null = null) {
    super(message); this.permanent = permanent; this.retryAfter = retryAfter
  }
}

const PRESETS = {
  // Both expose the same OpenAI-style /audio/transcriptions endpoint.
  groq: { url: 'https://api.groq.com/openai/v1', model: 'whisper-large-v3', verbose: true, keyVar: 'GROQ_API_KEY' },
  openai: { url: 'https://api.openai.com/v1', model: 'gpt-transcribe', verbose: false, keyVar: 'OPENAI_API_KEY' },
} as const

export type Env = (name: string) => string | undefined

/** Returns null when no key is configured: callers must report "not configured", never fake a result. */
export function createTranscriber(env: Env, fetcher: typeof fetch = fetch): Transcriber | null {
  const name = (env('TRANSCRIPTION_PROVIDER') ?? 'groq') as keyof typeof PRESETS
  const preset = PRESETS[name]
  if (!preset) return null
  const key = env(preset.keyVar)
  if (!key) return null
  const model = env('TRANSCRIPTION_MODEL') ?? preset.model

  return {
    provider: name,
    model,
    async transcribe(audio, { filename, language, offsetMs, durationMs }) {
      const form = new FormData()
      form.set('file', audio, filename)
      form.set('model', model)
      form.set('response_format', preset.verbose ? 'verbose_json' : 'json')
      if (preset.verbose) form.set('temperature', '0') // less invention on unclear audio
      if (language !== 'auto') form.set(preset.verbose ? 'language' : 'languages[]', language)

      const res = await fetcher(`${preset.url}/audio/transcriptions`, {
        method: 'POST', headers: { Authorization: `Bearer ${key}` }, body: form,
      })
      if (!res.ok) {
        const detail = (await res.text()).slice(0, 300)
        if (res.status === 429) throw new ProviderError('rate_limit', false, Number(res.headers.get('retry-after')) || 60)
        // bad audio / too large will never succeed; auth or server problems might
        throw new ProviderError(`provider ${res.status}: ${detail}`, [400, 413, 415].includes(res.status))
      }
      return parseResponse(await res.json(), offsetMs, durationMs)
    },
  }
}

interface RawSegment { start: number; end: number; text: string; avg_logprob?: number; no_speech_prob?: number }

export function parseResponse(body: { text?: string; language?: string; segments?: RawSegment[] }, offsetMs: number, durationMs: number): Transcription {
  const segments: Segment[] = body.segments
    ? body.segments.filter((s) => s.text.trim()).map((s) => ({
        start_ms: offsetMs + Math.round(s.start * 1000),
        end_ms: offsetMs + Math.round(s.end * 1000),
        text: s.text.trim(),
        // low confidence or probable silence: highlighted for the student to check, never "completed" by us
        unclear: (s.avg_logprob ?? 0) < -0.8 || (s.no_speech_prob ?? 0) > 0.6,
      }))
    : body.text?.trim() // models without timestamps: one paragraph per audio part
      ? [{ start_ms: offsetMs, end_ms: offsetMs + durationMs, text: body.text.trim(), unclear: false }]
      : []
  return { language: body.language ?? null, segments }
}
