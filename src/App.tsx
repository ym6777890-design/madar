import { useCallback, useEffect, useState } from 'react'
import { BrowserRouter, Link, Navigate, NavLink, Outlet, Route, Routes, useLocation } from 'react-router-dom'
import { Bell, BookOpen, ClipboardCheck, Home, Library, Megaphone, MessageCircle, Mic, Search, Settings, User, Users, WifiOff } from 'lucide-react'
import { configured, supabase } from './lib/supabase'
import { AppProvider, useApp } from './lib/app'
import { useT } from './lib/i18n'
import { FeedbackProvider, Logo, OnlineOnly, Skeleton } from './components/ui'
import { INVITE_KEY, JoinLink, Login, NoGroup, Onboarding, Setup } from './pages/Auth'
import Dashboard from './pages/Dashboard'
import { LibraryPage, Review, SubjectPage, Subjects } from './pages/Library'
import { Announcements, Chat, Notifications, Search as SearchPage, useNotificationText, type Notification } from './pages/Community'
import Record from './pages/Record'
import { RecordingDetail, Recordings } from './pages/Recordings'
import { Manage, ProfilePage } from './pages/Settings'
import { useAutoSync } from './recorder/useSync'

export default function App() {
  if (!configured) return <Setup />
  return (
    <AppProvider>
      <FeedbackProvider>
        <BrowserRouter basename={import.meta.env.BASE_URL}>
          <Gate />
        </BrowserRouter>
      </FeedbackProvider>
    </AppProvider>
  )
}

function Gate() {
  const { me, loading } = useApp()
  const { pathname } = useLocation()
  useAutoSync()
  if (pathname.startsWith('/join/')) localStorage.setItem(INVITE_KEY, pathname.slice(6))
  if (!me) return loading ? <div className="p-6"><Skeleton /></div> : <Login />
  if (!me.profile.display_name) return <Onboarding />
  // an existing member who signed in from an invite link comes back to it
  const invite = localStorage.getItem(INVITE_KEY)
  if (invite && me.memberships.length && pathname === '/') return <Navigate to={`/join/${invite}`} replace />
  return (
    <Routes>
      <Route path="/join/:token" element={<JoinLink />} />
      {!me.memberships.length ? <Route path="*" element={<NoGroup />} /> : (
        <Route element={<Layout />}>
          <Route index element={<Dashboard />} />
          <Route path="record" element={<Record />} />
          <Route path="recordings" element={<Recordings />} />
          <Route path="recordings/:id" element={<RecordingDetail />} />
          <Route path="profile" element={<ProfilePage />} />
          <Route element={<NeedsNetwork />}>
            <Route path="subjects" element={<Subjects />} />
            <Route path="subjects/:id" element={<SubjectPage />} />
            <Route path="library" element={<LibraryPage />} />
            <Route path="review" element={<Review />} />
            <Route path="chat" element={<Chat />} />
            <Route path="announcements" element={<Announcements />} />
            <Route path="notifications" element={<Notifications />} />
            <Route path="search" element={<SearchPage />} />
            <Route path="manage" element={<Manage />} />
          </Route>
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      )}
    </Routes>
  )
}

const NeedsNetwork = () => <OnlineOnly><Outlet /></OnlineOnly>

function useUnread() {
  const { me, online } = useApp()
  const text = useNotificationText()
  const [count, setCount] = useState(0)
  const load = useCallback(() => {
    void supabase.from('notifications').select('*', { count: 'exact', head: true }).is('read_at', null).then(({ count: n }) => setCount(n ?? 0))
  }, [])
  useEffect(() => {
    if (!online) return
    load()
    addEventListener('madar:notifications', load)
    const channel = supabase.channel('notifications')
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'notifications', filter: `user_id=eq.${me!.userId}` }, (p) => {
        load()
        // local alert while the app is open in the background (not server push)
        if (document.hidden && window.Notification?.permission === 'granted') {
          try { new window.Notification('مدار', { body: text(p.new as Notification), icon: `${import.meta.env.BASE_URL}icon-192.png` }) } catch { /* Android requires a service worker */ }
        }
      }).subscribe()
    return () => { removeEventListener('madar:notifications', load); void supabase.removeChannel(channel) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [online, me!.userId, load])
  return count
}

function Layout() {
  const { me, group, setGroup, isLeader, online } = useApp()
  const t = useT()
  const unread = useUnread()
  const { pathname } = useLocation()
  useEffect(() => { window.scrollTo(0, 0) }, [pathname])

  const links = [
    { to: '/', label: t('الرئيسية', 'Home'), icon: Home },
    { to: '/subjects', label: t('المواد', 'Subjects'), icon: BookOpen },
    { to: '/record', label: t('تسجيل', 'Record'), icon: Mic },
    { to: '/chat', label: t('الشات', 'Chat'), icon: MessageCircle },
    { to: '/library', label: t('المكتبة', 'Library'), icon: Library },
    { to: '/announcements', label: t('الإعلانات', 'Announcements'), icon: Megaphone },
    ...(isLeader ? [{ to: '/review', label: t('المراجعة', 'Review'), icon: ClipboardCheck }] : []),
    ...(isLeader || me!.isAdmin ? [{ to: '/manage', label: t('إدارة المجموعة', 'Manage'), icon: Users }] : []),
    { to: '/profile', label: t('حسابي', 'Account'), icon: Settings },
  ]
  const Badge = () => unread > 0 ? <span className="absolute -end-1 -top-1 grid min-w-4 place-items-center rounded-full bg-gold px-1 text-[10px] font-bold text-navy">{unread > 99 ? '99+' : unread}</span> : null
  const picker = me!.memberships.length > 1 && (
    <select value={group!.group_id} onChange={(e) => setGroup(e.target.value)} className="input w-auto max-w-40 !py-1 text-sm" aria-label={t('المجموعة', 'Group')}>
      {me!.memberships.map((m) => <option key={m.group_id} value={m.group_id}>{m.name}</option>)}
    </select>
  )

  return (
    <div className="min-h-dvh lg:flex">
      <aside className="no-print sticky top-0 hidden h-dvh w-64 shrink-0 flex-col gap-1 overflow-y-auto bg-navy p-4 text-white lg:flex">
        <Link to="/" className="mb-4"><Logo dark className="h-14" /></Link>
        {links.map(({ to, label, icon: I }) => (
          <NavLink key={to} to={to} end={to === '/'} className={({ isActive }) => `flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm ${isActive ? 'bg-white/12 font-bold text-gold' : 'text-white/80 hover:bg-white/6'}`}>
            <I className="size-5" aria-hidden />{label}
          </NavLink>
        ))}
      </aside>
      <div className="min-w-0 flex-1">
        <header className="no-print sticky top-0 z-20 flex items-center gap-2 bg-paper/95 px-4 py-2 backdrop-blur">
          <Link to="/" className="lg:hidden"><Logo className="h-10" /></Link>
          <span className="flex-1" />
          {picker}
          <Link to="/search" className="grid size-10 place-items-center rounded-full" aria-label={t('بحث', 'Search')}><Search className="size-5" /></Link>
          <Link to="/notifications" className="relative grid size-10 place-items-center rounded-full" aria-label={t('الإشعارات', 'Notifications')}><Bell className="size-5" /><Badge /></Link>
          <Link to="/profile" className="grid size-10 place-items-center rounded-full lg:hidden" aria-label={t('حسابي', 'Account')}><User className="size-5" /></Link>
        </header>
        {!online && <p role="status" className="no-print flex items-center justify-center gap-2 bg-gold/25 px-4 py-1.5 text-sm"><WifiOff className="size-4" />{t('أنت غير متصل — التسجيل يعمل بشكل طبيعي', 'You are offline — recording still works')}</p>}
        <main className="mx-auto max-w-4xl px-4 pt-3 pb-28 lg:pb-10"><Outlet /></main>
      </div>
      <nav className="no-print fixed inset-x-0 bottom-0 z-30 grid grid-cols-5 border-t border-navy/10 bg-white pb-[env(safe-area-inset-bottom)] lg:hidden">
        {links.slice(0, 5).map(({ to, label, icon: I }) => (
          <NavLink key={to} to={to} end={to === '/'} className={({ isActive }) => `flex flex-col items-center gap-0.5 py-2 text-[11px] ${isActive ? 'font-bold text-forest' : 'text-muted'}`}>
            <span className={to === '/record' ? '-mt-6 grid size-12 place-items-center rounded-full bg-gold text-navy shadow-soft' : ''}><I className="size-5" aria-hidden /></span>{label}
          </NavLink>
        ))}
      </nav>
    </div>
  )
}
