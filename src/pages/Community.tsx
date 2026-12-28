import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Bell, Flag, Paperclip, Send, Trash2 } from 'lucide-react'
import { supabase, must, signedUrl } from '../lib/supabase'
import { useApp, useQuery } from '../lib/app'
import { useFormat, useT } from '../lib/i18n'
import { Avatar, Button, Empty, ErrorBox, Field, Load, Panel, Skeleton, Title, useAction, useFeedback } from '../components/ui'
import { checkFile, putFile, MAX_CHAT } from '../lib/files'

export function Announcements() {
  const { group, isLeader } = useApp()
  const t = useT()
  const fmt = useFormat()
  const { busy, run } = useAction()
  const { confirm } = useFeedback()
  const q = useQuery(() => must(supabase.from('announcements').select('*').eq('group_id', group!.group_id).order('created_at', { ascending: false }).limit(50)), [group!.group_id])
  const send = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const form = e.currentTarget
    const f = new FormData(form)
    void run(async () => {
      await must(supabase.from('announcements').insert({ group_id: group!.group_id, title: f.get('title'), body: f.get('body') }))
      form.reset()
      await q.reload()
    }, t('نُشر الإعلان', 'Published'))
  }
  return (
    <div className="space-y-4">
      <Title>{t('الإعلانات', 'Announcements')}</Title>
      {isLeader && (
        <Panel>
          <form onSubmit={send} className="space-y-3">
            <Field label={t('العنوان', 'Title')}>{(id) => <input id={id} name="title" required minLength={2} maxLength={160} className="input" />}</Field>
            <Field label={t('نص الإعلان', 'Message')}>{(id) => <textarea id={id} name="body" required maxLength={4000} rows={3} className="input" />}</Field>
            <Button type="submit" busy={busy}>{t('نشر', 'Publish')}</Button>
          </form>
        </Panel>
      )}
      <Load q={q} empty={t('لا توجد إعلانات بعد.', 'No announcements yet.')}>{(rows) => rows!.map((a) => (
        <Panel key={a.id}>
          <div className="flex items-start justify-between gap-2">
            <h2 className="font-bold">{a.title}</h2>
            {isLeader && <Button variant="ghost" aria-label={t('حذف', 'Delete')} onClick={async () => {
              if (await confirm({ title: t('حذف الإعلان؟', 'Delete announcement?'), ok: t('حذف', 'Delete'), danger: true }))
                await run(async () => { await must(supabase.from('announcements').delete().eq('id', a.id)); await q.reload() })
            }}><Trash2 className="size-4" /></Button>}
          </div>
          <p className="mt-1 text-sm leading-relaxed whitespace-pre-wrap">{a.body}</p>
          <p className="mt-2 text-xs text-muted">{fmt.date(a.created_at)}</p>
        </Panel>
      ))}</Load>
    </div>
  )
}

interface Message {
  id: string; sender_id: string | null; body: string | null; created_at: string; deleted_at: string | null
  attachment_path: string | null; attachment_name: string | null
}
interface Person { id: string; display_name: string | null; avatar_path: string | null }
const PAGE = 30
const merge = (a: Message[], b: Message[]) =>
  [...new Map([...a, ...b].map((m) => [m.id, m])).values()].sort((x, y) => x.created_at.localeCompare(y.created_at))

export function Chat() {
  const { group, me, isLeader } = useApp()
  const gid = group!.group_id
  const t = useT()
  const fmt = useFormat()
  const { busy, run } = useAction()
  const { confirm, ask } = useFeedback()
  const [messages, setMessages] = useState<Message[] | null>(null)
  const [more, setMore] = useState(false)
  const [error, setError] = useState('')
  const [people, setPeople] = useState<Map<string, Person>>(new Map())
  const [reads, setReads] = useState<{ user_id: string; last_read_at: string }[]>([])
  const [file, setFile] = useState<File | null>(null)
  const bottom = useRef<HTMLDivElement>(null)

  const page = useCallback(async (before?: string) => {
    let query = supabase.from('chat_messages').select('*').eq('group_id', gid).order('created_at', { ascending: false }).limit(PAGE)
    if (before) query = query.lt('created_at', before)
    const rows = (await must(query)) as Message[]
    setMore(rows.length === PAGE)
    setMessages((m) => merge(m ?? [], rows))
  }, [gid])

  const markRead = useCallback(async () => {
    await supabase.from('chat_reads').upsert({ group_id: gid, last_read_at: new Date().toISOString() }, { onConflict: 'group_id,user_id' })
    await supabase.from('notifications').update({ read_at: new Date().toISOString() }).eq('group_id', gid).eq('type', 'message').is('read_at', null)
    const { data } = await supabase.from('chat_reads').select('user_id, last_read_at').eq('group_id', gid)
    setReads(data ?? [])
  }, [gid])

  useEffect(() => {
    setMessages(null)
    page().then(markRead).catch((e) => setError(e.message))
    void supabase.from('group_members').select('profiles(id, display_name, avatar_path)').eq('group_id', gid).then(({ data }) =>
      setPeople(new Map((data as unknown as { profiles: Person }[] ?? []).map((r) => [r.profiles.id, r.profiles]))))
    const channel = supabase.channel(`chat-${gid}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'chat_messages', filter: `group_id=eq.${gid}` }, (p) => {
        setMessages((m) => merge(m ?? [], [p.new as Message]))
        if (p.eventType === 'INSERT') void markRead()
      })
      .subscribe((status) => { if (status === 'SUBSCRIBED') void page() }) // fill any gap after a reconnect
    return () => void supabase.removeChannel(channel)
  }, [gid, page, markRead])

  const lastId = messages?.at(-1)?.id
  useEffect(() => { bottom.current?.scrollIntoView({ block: 'end' }) }, [lastId])

  const send = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const form = e.currentTarget
    const body = String(new FormData(form).get('body')).trim()
    if (!body && !file) return
    void run(async () => {
      let attachment = {}
      if (file) {
        const info = await checkFile(file, MAX_CHAT, ['pdf', 'png', 'jpg', 'jpeg', 'webp', 'txt'])
        const path = await putFile('chat', `${gid}/${me!.userId}`, file, info)
        attachment = { attachment_path: path, attachment_name: file.name.slice(-200), attachment_mime: info.mime, attachment_size: file.size }
      }
      await must(supabase.from('chat_messages').insert({ group_id: gid, body: body || null, ...attachment }))
      form.reset()
      setFile(null)
      await page()
    })
  }
  const remove = async (m: Message) => {
    if (!(await confirm({ title: t('حذف الرسالة؟', 'Delete message?'), ok: t('حذف', 'Delete'), danger: true }))) return
    await run(async () => {
      if (m.attachment_path) await supabase.storage.from('chat').remove([m.attachment_path])
      await must(supabase.rpc('delete_chat_message', { p_id: m.id }))
      await page()
    })
  }
  const report = async (m: Message) => {
    const reason = await ask({ title: t('الإبلاغ عن رسالة', 'Report message'), label: t('ما المشكلة؟', 'What is wrong?'), ok: t('إرسال', 'Send') })
    if (reason) await run(() => must(supabase.from('reports').insert({ group_id: gid, target_type: 'message', target_id: m.id, reason })), t('وصل البلاغ للمشرف', 'Report sent'))
  }
  const openFile = (m: Message) => run(async () => { location.assign(await signedUrl('chat', m.attachment_path!, m.attachment_name!)) })

  const myLast = [...(messages ?? [])].reverse().find((m) => m.sender_id === me!.userId && !m.deleted_at)
  const seen = myLast ? reads.filter((r) => r.user_id !== me!.userId && r.last_read_at >= myLast.created_at).length : 0

  if (error) return <ErrorBox message={error} />
  return (
    <div className="flex min-h-[calc(100dvh-12rem)] flex-col">
      <Title>{t('شات المجموعة', 'Group chat')}</Title>
      <div className="flex-1 space-y-3" aria-live="polite">
        {messages === null ? <Skeleton rows={4} /> : (
          <>
            {more && <Button variant="soft" className="mx-auto flex" onClick={() => run(() => page(messages[0].created_at))}>{t('رسائل أقدم', 'Older messages')}</Button>}
            {!messages.length && <Empty>{t('ابدأ المحادثة.', 'Start the conversation.')}</Empty>}
            {messages.map((m) => {
              const mine = m.sender_id === me!.userId
              const person = people.get(m.sender_id ?? '')
              return (
                <div key={m.id} className={`flex items-end gap-2 ${mine ? 'flex-row-reverse' : ''}`}>
                  <Avatar path={person?.avatar_path} name={person?.display_name} size={30} />
                  <div className={`max-w-[78%] rounded-2xl px-3 py-2 text-sm shadow-soft ${mine ? 'bg-navy text-white' : 'bg-white'}`}>
                    {!mine && <p className="text-xs font-bold text-forest">{person?.display_name ?? t('عضو سابق', 'Former member')}</p>}
                    {m.deleted_at ? <p className="italic opacity-60">{t('رسالة محذوفة', 'Message deleted')}</p> : (
                      <>
                        {m.body && <p className="leading-relaxed break-words whitespace-pre-wrap">{m.body}</p>}
                        {m.attachment_path && <button onClick={() => openFile(m)} className="flex items-center gap-1 underline"><Paperclip className="size-3.5" />{m.attachment_name}</button>}
                      </>
                    )}
                    <div className="mt-1 flex items-center gap-2 text-[11px] opacity-65">
                      <time>{fmt.date(m.created_at)} {fmt.time(m.created_at)}</time>
                      {!m.deleted_at && (mine || isLeader) && <button onClick={() => remove(m)} aria-label={t('حذف', 'Delete')} className="p-1"><Trash2 className="size-3.5" /></button>}
                      {!m.deleted_at && !mine && <button onClick={() => report(m)} aria-label={t('إبلاغ', 'Report')} className="p-1"><Flag className="size-3.5" /></button>}
                    </div>
                  </div>
                </div>
              )
            })}
            {seen > 0 && <p className="text-end text-xs text-muted">{t(`شاهد آخر رسالة لك: ${seen}`, `Seen by ${seen}`)}</p>}
          </>
        )}
        <div ref={bottom} />
      </div>
      <form onSubmit={send} className="sticky bottom-20 mt-3 rounded-2xl bg-white p-2 shadow-soft lg:bottom-3">
        {file && <button type="button" onClick={() => setFile(null)} className="mb-1 text-xs text-forest">📎 {file.name} ✕</button>}
        <div className="flex gap-2">
          <label className="grid size-11 shrink-0 cursor-pointer place-items-center rounded-xl bg-navy/6" title={t('إرفاق (حتى 10MB)', 'Attach (up to 10MB)')}>
            <Paperclip className="size-4" aria-hidden />
            <input type="file" className="sr-only" aria-label={t('إرفاق ملف', 'Attach file')} accept=".pdf,.png,.jpg,.jpeg,.webp,.txt" onChange={(e) => { setFile(e.target.files?.[0] ?? null); e.target.value = '' }} />
          </label>
          <input name="body" maxLength={4000} autoComplete="off" className="input" placeholder={t('اكتب رسالة', 'Write a message')} aria-label={t('الرسالة', 'Message')} />
          <Button type="submit" busy={busy} aria-label={t('إرسال', 'Send')}><Send className="size-4 rtl:-scale-x-100" /></Button>
        </div>
      </form>
    </div>
  )
}

export interface Notification { id: string; type: string; data: { title?: string; name?: string; reason?: string }; link: string | null; read_at: string | null; created_at: string }

export function useNotificationText() {
  const t = useT()
  return (n: Pick<Notification, 'type' | 'data'>) => {
    const title = n.data.title ?? ''
    const map: Record<string, string> = {
      material_pending: t(`ملف جديد بانتظار المراجعة: ${title}`, `New file to review: ${title}`),
      material_approved: t(`تم قبول ملفك: ${title}`, `Your file was approved: ${title}`),
      material_rejected: t(`تم رفض ملفك: ${title} — ${n.data.reason ?? ''}`, `Your file was rejected: ${title} — ${n.data.reason ?? ''}`),
      material_new: t(`ملف جديد في المكتبة: ${title}`, `New in the library: ${title}`),
      announcement: t(`إعلان: ${title}`, `Announcement: ${title}`),
      member_joined: t(`انضم ${n.data.name ?? 'عضو جديد'} إلى المجموعة`, `${n.data.name ?? 'A new member'} joined`),
      message: t('رسائل جديدة في الشات', 'New chat messages'),
      report: t('بلاغ جديد يحتاج مراجعة', 'A new report needs attention'),
      transcription_done: t(`اكتمل تفريغ: ${title}`, `Transcript ready: ${title}`),
      transcription_failed: t(`فشل تفريغ: ${title}`, `Transcription failed: ${title}`),
    }
    return map[n.type] ?? n.type
  }
}

export function Notifications() {
  const t = useT()
  const fmt = useFormat()
  const text = useNotificationText()
  const nav = useNavigate()
  const { run } = useAction()
  const q = useQuery(() => must(supabase.from('notifications').select('*').order('created_at', { ascending: false }).limit(60)), [])
  const read = async (ids: string[]) => { await must(supabase.from('notifications').update({ read_at: new Date().toISOString() }).in('id', ids)); dispatchEvent(new Event('madar:notifications')) }
  const canAsk = 'Notification' in window && window.Notification.permission === 'default'
  return (
    <div className="space-y-3">
      <Title actions={<>
        {canAsk && <Button variant="soft" onClick={() => void window.Notification.requestPermission().then(() => q.reload())}>{t('تنبيهات المتصفح', 'Browser alerts')}</Button>}
        <Button variant="soft" onClick={() => run(async () => { await read((q.data ?? []).filter((n) => !n.read_at).map((n) => n.id)); await q.reload() })}>{t('تعليم الكل كمقروء', 'Mark all read')}</Button>
      </>}>{t('الإشعارات', 'Notifications')}</Title>
      <Load q={q} empty={t('لا توجد إشعارات.', 'No notifications.')}>{(rows) => (
        <ul className="divide-y divide-navy/8 rounded-2xl bg-white px-2 shadow-soft">
          {(rows as Notification[]).map((n) => (
            <li key={n.id}>
              <button className="flex w-full items-center gap-3 p-3 text-start text-sm" onClick={() => run(async () => { await read([n.id]); if (n.link) nav(n.link); else await q.reload() })}>
                <Bell className={`size-4 shrink-0 ${n.read_at ? 'text-muted' : 'text-gold'}`} aria-hidden />
                <span className={`flex-1 ${n.read_at ? 'text-muted' : 'font-semibold'}`}>{text(n)}</span>
                <time className="text-xs text-muted">{fmt.date(n.created_at)}</time>
              </button>
            </li>
          ))}
        </ul>
      )}</Load>
    </div>
  )
}

export function Search() {
  const { group, me } = useApp()
  const t = useT()
  const fmt = useFormat()
  const [input, setInput] = useState('')
  const [filters, setFilters] = useState({ q: '', subject: '', type: '', days: '' })
  const subjects = me!.subjects.filter((s) => s.group_id === group!.group_id)
  useEffect(() => { const id = setTimeout(() => setFilters((f) => ({ ...f, q: input.trim() })), 350); return () => clearTimeout(id) }, [input])
  const q = useQuery(async () => filters.q.length < 2 ? null : must(supabase.rpc('search_all', {
    p_q: filters.q, p_group: group!.group_id, p_subject: filters.subject || null, p_type: filters.type || null,
    p_from: filters.days ? new Date(Date.now() - Number(filters.days) * 86400000).toISOString() : null,
  })), [JSON.stringify(filters), group!.group_id])
  const types: Record<string, string> = { subject: t('مادة', 'Subject'), summary: t('ملخص', 'Summary'), file: t('ملف', 'File'), lecture: t('محاضرة', 'Lecture'), announcement: t('إعلان', 'Announcement'), recording: t('تسجيل', 'Recording') }
  const link = (r: { type: string; id: string; subject_id: string | null }) =>
    r.type === 'recording' ? `/recordings/${r.id}` : r.type === 'announcement' ? '/announcements' : r.subject_id ? `/subjects/${r.subject_id}` : '/library'
  return (
    <div className="space-y-3">
      <Title>{t('البحث', 'Search')}</Title>
      <input type="search" autoFocus value={input} onChange={(e) => setInput(e.target.value)} className="input" placeholder={t('مواد، ملخصات، محاضرات، نصوص تسجيلاتك…', 'Subjects, summaries, lectures, your transcripts…')} aria-label={t('بحث', 'Search')} />
      <div className="flex flex-wrap gap-2">
        <select className="input w-auto" value={filters.subject} onChange={(e) => setFilters({ ...filters, subject: e.target.value })} aria-label={t('المادة', 'Subject')}><option value="">{t('كل المواد', 'All subjects')}</option>{subjects.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
        <select className="input w-auto" value={filters.type} onChange={(e) => setFilters({ ...filters, type: e.target.value })} aria-label={t('النوع', 'Type')}><option value="">{t('كل الأنواع', 'All types')}</option>{Object.entries(types).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        <select className="input w-auto" value={filters.days} onChange={(e) => setFilters({ ...filters, days: e.target.value })} aria-label={t('التاريخ', 'Date')}><option value="">{t('أي وقت', 'Any time')}</option><option value="7">{t('آخر أسبوع', 'Past week')}</option><option value="30">{t('آخر شهر', 'Past month')}</option><option value="180">{t('آخر 6 أشهر', 'Past 6 months')}</option></select>
      </div>
      {filters.q.length < 2 ? <Empty>{t('اكتب حرفين على الأقل.', 'Type at least two characters.')}</Empty> : (
        <Load q={q} empty={t('لا توجد نتائج.', 'No results.')}>{(rows) => (
          <ul className="divide-y divide-navy/8 rounded-2xl bg-white px-4 shadow-soft">
            {(rows as { type: string; id: string; title: string; snippet: string | null; subject_id: string | null; created_at: string }[] ?? []).map((r) => (
              <li key={r.type + r.id}><Link to={link(r)} className="block py-3">
                <span className="me-2 rounded-full bg-forest/10 px-2 py-0.5 text-xs text-forest">{types[r.type]}</span><strong>{r.title}</strong>
                <span className="mt-0.5 block text-sm text-muted">{r.snippet}</span><time className="text-xs text-muted">{fmt.date(r.created_at)}</time>
              </Link></li>
            ))}
          </ul>
        )}</Load>
      )}
    </div>
  )
}
