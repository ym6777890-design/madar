import { createClient } from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined
const key = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined // public by design; RLS protects the data

export const configured = !!url && !!key
export const supabase = createClient(url ?? 'http://not-configured.invalid', key ?? 'not-configured', {
  auth: { flowType: 'pkce', persistSession: true, autoRefreshToken: true },
})

/** Throws the database error so callers can show it; returns the data. */
export async function must<T>(q: PromiseLike<{ data: T; error: { message: string } | null }>): Promise<T> {
  const { data, error } = await q
  if (error) throw new Error(error.message)
  return data
}

export async function signedUrl(bucket: string, path: string, download?: string) {
  const { data, error } = await supabase.storage.from(bucket).createSignedUrl(path, 120, download ? { download } : undefined)
  if (error) throw new Error(error.message)
  return data.signedUrl
}

/** Calls an Edge Function and returns its error code instead of an opaque failure. */
export async function invoke(name: string, body: unknown): Promise<string | null> {
  const { error } = await supabase.functions.invoke(name, { body: body as Record<string, unknown> })
  if (!error) return null
  const res = (error as { context?: Response }).context
  const code = res ? (await res.json().catch(() => null))?.code : null
  return code ?? (res?.status === 404 ? 'not_deployed' : 'network')
}
