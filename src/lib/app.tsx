// Signed-in identity, group membership, connectivity and data loading.
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { supabase } from './supabase'

export interface Profile {
  id: string; display_name: string | null; university: string | null; college: string | null
  avatar_path: string | null
}
export interface Membership { group_id: string; role: 'member' | 'leader'; name: string }
export interface Subject { id: string; group_id: string; name: string; description: string | null; icon: string }

interface Identity { userId: string; email: string; profile: Profile; memberships: Membership[]; isAdmin: boolean; subjects: Subject[] }
interface App {
  loading: boolean
  online: boolean
  me: Identity | null
  group: Membership | null
  isLeader: boolean
  setGroup: (id: string) => void
  reload: () => Promise<void>
  signOut: () => Promise<void>
}

const Ctx = createContext<App>(null!)
export const useApp = () => useContext(Ctx)

// Cached so the recorder opens with no network (and with an expired token).
const CACHE = 'madar.identity'
const cached = (): Identity | null => { try { return JSON.parse(localStorage.getItem(CACHE) ?? 'null') } catch { return null } }

async function fetchIdentity(userId: string, email: string): Promise<Identity> {
  const [p, m, a] = await Promise.all([
    supabase.from('profiles').select('*').eq('id', userId).single(),
    supabase.from('group_members').select('group_id, role, groups(name)').eq('user_id', userId),
    supabase.from('platform_admins').select('user_id'),
  ])
  if (p.error || m.error || a.error) throw new Error((p.error ?? m.error ?? a.error)!.message)
  const memberships = (m.data as unknown as { group_id: string; role: Membership['role']; groups: { name: string } }[])
    .map((r) => ({ group_id: r.group_id, role: r.role, name: r.groups.name }))
  const s = memberships.length
    ? await supabase.from('subjects').select('id, group_id, name, description, icon').in('group_id', memberships.map((x) => x.group_id)).order('name')
    : { data: [] }
  return { userId, email, profile: p.data as Profile, memberships, isAdmin: !!a.data?.length, subjects: (s.data ?? []) as Subject[] }
}

export function AppProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Identity | null>(cached)
  const [loading, setLoading] = useState(true)
  const [online, setOnline] = useState(navigator.onLine)
  const [groupId, setGroupId] = useState(() => localStorage.getItem('madar.group'))
  const run = useRef(0)

  const reload = useCallback(async () => {
    const turn = ++run.current
    const { data, error } = await supabase.auth.getSession()
    const user = data.session?.user
    if (user) {
      try {
        const identity = await fetchIdentity(user.id, user.email ?? '')
        if (turn !== run.current) return
        localStorage.setItem(CACHE, JSON.stringify(identity))
        setMe(identity)
      } catch {
        if (cached()?.userId !== user.id) setMe(null) // otherwise keep the offline copy
      }
    } else if (!error && navigator.onLine) {
      localStorage.removeItem(CACHE)
      setMe(null)
    } // offline with an unrefreshable token: keep the cached identity
    setLoading(false)
  }, [])

  useEffect(() => {
    void reload()
    const { data } = supabase.auth.onAuthStateChange((event) => {
      if (event === 'SIGNED_OUT') { localStorage.removeItem(CACHE); setMe(null) }
      // deferred: calling supabase inside this callback deadlocks the client
      if (event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED') setTimeout(() => void reload(), 0)
    })
    const up = () => { setOnline(true); void reload() }
    const down = () => setOnline(false)
    addEventListener('online', up)
    addEventListener('offline', down)
    return () => { data.subscription.unsubscribe(); removeEventListener('online', up); removeEventListener('offline', down) }
  }, [reload])

  const group = me?.memberships.find((m) => m.group_id === groupId) ?? me?.memberships[0] ?? null
  const value: App = {
    loading, online, me, group, isLeader: group?.role === 'leader', reload,
    setGroup: (id) => { localStorage.setItem('madar.group', id); setGroupId(id) },
    signOut: async () => {
      await supabase.auth.signOut({ scope: 'local' })
      localStorage.removeItem(CACHE)
      setMe(null)
    },
  }
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

/** Small data hook: loading / error / reload. */
export function useQuery<T>(fn: () => Promise<T>, deps: unknown[]) {
  const [state, setState] = useState<{ data?: T; error?: string; loading: boolean }>({ loading: true })
  const run = useRef(0)
  const load = useCallback(async () => {
    const turn = ++run.current
    try {
      const data = await fn()
      if (turn === run.current) setState({ data, loading: false })
    } catch (e) {
      if (turn === run.current) setState((s) => ({ ...s, error: (e as Error).message, loading: false }))
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)
  useEffect(() => { setState({ loading: true }); void load() }, [load])
  return { ...state, reload: load }
}
