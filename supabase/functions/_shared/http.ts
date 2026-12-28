import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@^2'

export const env = (n: string) => Deno.env.get(n)

const cors = {
  'Access-Control-Allow-Origin': env('APP_ORIGIN') ?? '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-cron-secret',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

export const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

export const admin = (): SupabaseClient =>
  createClient(env('SUPABASE_URL')!, env('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } })

/** The signed-in caller, verified against Supabase Auth (not just decoded). */
export async function caller(req: Request) {
  const token = req.headers.get('Authorization')?.replace(/^Bearer /i, '')
  if (!token) return null
  const { data } = await admin().auth.getUser(token)
  return data.user
}

export const serve = (handler: (req: Request) => Promise<Response>) =>
  Deno.serve(async (req) => {
    if (req.method === 'OPTIONS') return new Response(null, { headers: cors })
    if (req.method !== 'POST') return json({ code: 'method' }, 405)
    try { return await handler(req) } catch (e) { console.error(e); return json({ code: 'server' }, 500) }
  })
