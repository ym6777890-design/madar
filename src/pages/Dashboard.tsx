import { Link } from 'react-router-dom'
import { BookOpen, FileText, Megaphone, MessageCircle, Mic } from 'lucide-react'
import { supabase, must } from '../lib/supabase'
import { useApp, useQuery } from '../lib/app'
import { useFormat, useT } from '../lib/i18n'
import { Avatar, Empty, Load, OnlineOnly, Panel } from '../components/ui'

export default function Dashboard() {
  const { me, group } = useApp()
  const t = useT()
  return (
    <div className="space-y-5">
      <header className="flex items-center gap-3">
        <Avatar path={me!.profile.avatar_path} name={me!.profile.display_name} size={52} />
        <div>
          <h1 className="text-xl font-bold">{t('أهلًا', 'Hello')}، {me!.profile.display_name}</h1>
          <p className="text-sm text-muted">{group!.name}</p>
        </div>
      </header>
      <Link to="/record" className="flex items-center gap-4 rounded-2xl bg-gradient-to-l from-navy to-forest p-5 text-white shadow-soft">
        <span className="grid size-12 place-items-center rounded-full bg-gold text-navy"><Mic aria-hidden /></span>
        <span>
          <strong className="block text-lg">{t('سجّل محاضرة', 'Record a lecture')}</strong>
          <span className="text-sm opacity-85">{t('يعمل بدون إنترنت', 'Works offline')}</span>
        </span>
      </Link>
      <OnlineOnly><Overview /></OnlineOnly>
    </div>
  )
}

function Overview() {
  const { group, me } = useApp()
  const t = useT()
  const fmt = useFormat()
  const gid = group!.group_id
  const q = useQuery(async () => {
    const count = async (table: string, extra?: [string, string]) => {
      let c = supabase.from(table).select('*', { count: 'exact', head: true }).eq('group_id', gid)
      if (extra) c = c.eq(extra[0], extra[1])
      const { count: n, error } = await c
      if (error) throw new Error(error.message)
      return n ?? 0
    }
    const [announcements, files, messages, notes, recordings, subjects, materials, lectures] = await Promise.all([
      must(supabase.from('announcements').select('id, title, created_at').eq('group_id', gid).order('created_at', { ascending: false }).limit(3)),
      must(supabase.from('materials').select('id, title, created_at, subject_id').eq('group_id', gid).eq('status', 'approved').order('created_at', { ascending: false }).limit(4)),
      must(supabase.from('chat_messages').select('id, body, created_at, profiles!chat_messages_sender_id_fkey(display_name)').eq('group_id', gid).is('deleted_at', null).order('created_at', { ascending: false }).limit(3)),
      must(supabase.from('notifications').select('id').is('read_at', null)),
      must(supabase.from('lecture_recordings').select('id, title, recorded_at').or(`owner_id.eq.${me!.userId},and(shared_with_group.eq.true,group_id.eq.${gid})`).order('recorded_at', { ascending: false }).limit(3)),
      count('subjects'), count('materials', ['status', 'approved']), count('lectures'),
    ])
    return { announcements, files, messages, unread: notes!.length, recordings, stats: { subjects, materials, lectures } }
  }, [gid])

  const Section = ({ title, to, icon, rows, empty }: { title: string; to: string; icon: React.ReactNode; rows: { id: string; a: string; b?: string; to?: string }[]; empty: string }) => (
    <Panel>
      <div className="mb-2 flex items-center justify-between">
        <h2 className="flex items-center gap-2 font-bold">{icon}{title}</h2>
        <Link to={to} className="text-sm font-semibold text-forest">{t('الكل', 'All')}</Link>
      </div>
      {rows.length ? (
        <ul className="divide-y divide-navy/6">
          {rows.map((r) => (
            <li key={r.id}><Link to={r.to ?? to} className="flex justify-between gap-3 py-2.5 text-sm"><span className="truncate">{r.a}</span><span className="shrink-0 text-muted">{r.b}</span></Link></li>
          ))}
        </ul>
      ) : <Empty>{empty}</Empty>}
    </Panel>
  )

  return (
    <Load q={q}>{(d) => (
      <div className="space-y-4">
        <dl className="grid grid-cols-4 gap-2 rounded-2xl bg-white p-4 text-center shadow-soft">
          {[[t('المواد', 'Subjects'), d.stats.subjects, '/subjects'], [t('الملفات', 'Files'), d.stats.materials, '/library'],
            [t('المحاضرات', 'Lectures'), d.stats.lectures, '/subjects'], [t('إشعارات جديدة', 'Unread'), d.unread, '/notifications']].map(([label, n, to]) => (
            <Link key={label as string} to={to as string}><dd className="text-2xl font-bold text-forest">{n}</dd><dt className="text-xs text-muted">{label}</dt></Link>
          ))}
        </dl>
        <div className="grid gap-4 md:grid-cols-2">
          <Section title={t('آخر الإعلانات', 'Announcements')} to="/announcements" icon={<Megaphone className="size-4 text-gold" aria-hidden />} empty={t('لا توجد إعلانات', 'No announcements')}
            rows={d.announcements!.map((x) => ({ id: x.id, a: x.title, b: fmt.date(x.created_at) }))} />
          <Section title={t('آخر الملفات', 'Latest files')} to="/library" icon={<FileText className="size-4 text-gold" aria-hidden />} empty={t('لا توجد ملفات معتمدة بعد', 'No approved files yet')}
            rows={d.files!.map((x) => ({ id: x.id, a: x.title, b: fmt.date(x.created_at), to: x.subject_id ? `/subjects/${x.subject_id}` : '/library' }))} />
          <Section title={t('المحاضرات المسجلة', 'Recorded lectures')} to="/recordings" icon={<BookOpen className="size-4 text-gold" aria-hidden />} empty={t('لا توجد تسجيلات مرفوعة', 'No uploaded recordings')}
            rows={d.recordings!.map((x) => ({ id: x.id, a: x.title, b: fmt.date(x.recorded_at), to: `/recordings/${x.id}` }))} />
          <Section title={t('أحدث الرسائل', 'Latest messages')} to="/chat" icon={<MessageCircle className="size-4 text-gold" aria-hidden />} empty={t('لا توجد رسائل', 'No messages')}
            rows={(d.messages as unknown as { id: string; body: string | null; profiles: { display_name: string } | null }[]).map((x) => ({ id: x.id, a: `${x.profiles?.display_name ?? '—'}: ${x.body ?? '📎'}` }))} />
        </div>
      </div>
    )}</Load>
  )
}
