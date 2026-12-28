import { useState, type FormEvent } from 'react'
import { Link, useParams } from 'react-router-dom'
import { Archive, BookOpen, Calculator, Check, Download, Eye, FlaskConical, Flag, Globe, Lock, LockOpen, Pencil, Plus, Star, Trash2, Upload, X } from 'lucide-react'
import { supabase, must, signedUrl } from '../lib/supabase'
import { useApp, useQuery, type Subject } from '../lib/app'
import { useFormat, useT } from '../lib/i18n'
import { Button, Empty, Field, Load, Panel, Title, useAction, useFeedback } from '../components/ui'
import { checkFile, putFile, MAX_MATERIAL } from '../lib/files'

const ICONS = { book: BookOpen, flask: FlaskConical, calc: Calculator, globe: Globe }
const SubjectIcon = ({ icon }: { icon: string }) => { const I = ICONS[icon as keyof typeof ICONS] ?? BookOpen; return <I className="size-5" aria-hidden /> }

const useCategories = () => {
  const t = useT()
  return { summary: t('ملخص', 'Summary'), notes: t('مذكرة', 'Notes'), review: t('مراجعة', 'Review'), lecture: t('محاضرة', 'Lecture'), other: t('أخرى', 'Other') }
}

export function Subjects() {
  const { me, group, isLeader, reload } = useApp()
  const t = useT()
  const { busy, run } = useAction()
  const [adding, setAdding] = useState(false)
  const subjects = me!.subjects.filter((s) => s.group_id === group!.group_id)
  const add = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    void run(async () => {
      await must(supabase.from('subjects').insert({ group_id: group!.group_id, name: f.get('name'), description: f.get('description'), icon: f.get('icon') }))
      await reload()
      setAdding(false)
    }, t('تمت إضافة المادة', 'Subject added'))
  }
  return (
    <>
      <Title actions={isLeader && <Button onClick={() => setAdding(!adding)}><Plus className="size-4" aria-hidden />{t('مادة جديدة', 'New subject')}</Button>}>{t('المواد الدراسية', 'Subjects')}</Title>
      {adding && (
        <Panel className="mb-4">
          <form onSubmit={add} className="space-y-3">
            <Field label={t('اسم المادة', 'Name')}>{(id) => <input id={id} name="name" required maxLength={100} className="input" />}</Field>
            <Field label={t('وصف (اختياري)', 'Description (optional)')}>{(id) => <input id={id} name="description" maxLength={500} className="input" />}</Field>
            <Field label={t('الأيقونة', 'Icon')}>{(id) => (
              <select id={id} name="icon" className="input">
                <option value="book">{t('كتاب', 'Book')}</option><option value="flask">{t('معمل', 'Lab')}</option>
                <option value="calc">{t('رياضيات', 'Maths')}</option><option value="globe">{t('لغات', 'Languages')}</option>
              </select>)}
            </Field>
            <Button type="submit" busy={busy}>{t('حفظ', 'Save')}</Button>
          </form>
        </Panel>
      )}
      {subjects.length ? (
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {subjects.map((s) => (
            <li key={s.id}>
              <Link to={`/subjects/${s.id}`} className="flex h-full items-center gap-3 rounded-2xl bg-white p-4 shadow-soft">
                <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-forest/10 text-forest"><SubjectIcon icon={s.icon} /></span>
                <span><strong className="block">{s.name}</strong><span className="text-sm text-muted">{s.description}</span></span>
              </Link>
            </li>
          ))}
        </ul>
      ) : <Empty>{isLeader ? t('أضف أول مادة للمجموعة.', 'Add the first subject.') : t('لم يضف الليدر مواد بعد.', 'No subjects yet.')}</Empty>}
    </>
  )
}

export function SubjectPage() {
  const { id } = useParams()
  const { me, isLeader, reload } = useApp()
  const t = useT()
  const fmt = useFormat()
  const { busy, run } = useAction()
  const { confirm } = useFeedback()
  const subject = me!.subjects.find((s) => s.id === id)
  const extra = useQuery(async () => ({
    lectures: await must(supabase.from('lectures').select('*').eq('subject_id', id).order('held_at', { ascending: false })),
    recordings: await must(supabase.from('lecture_recordings').select('id, title, recorded_at, shared_with_group').eq('subject_id', id).order('recorded_at', { ascending: false })),
  }), [id])
  if (!subject) return <Empty>{t('المادة غير موجودة.', 'Subject not found.')}</Empty>

  const addLecture = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const form = e.currentTarget
    void run(async () => {
      await must(supabase.from('lectures').insert({ group_id: subject.group_id, subject_id: subject.id, title: new FormData(form).get('title') }))
      form.reset()
      await extra.reload()
    }, t('تمت الإضافة', 'Added'))
  }
  const remove = async () => {
    if (!(await confirm({ title: t('حذف المادة؟', 'Delete subject?'), body: t('الملفات تبقى في المكتبة بدون مادة.', 'Files stay in the library without a subject.'), ok: t('حذف', 'Delete'), danger: true }))) return
    await run(async () => { await must(supabase.from('subjects').delete().eq('id', subject.id)); await reload() })
  }
  return (
    <div className="space-y-4">
      <Title hint={subject.description} actions={isLeader && <Button variant="danger" onClick={remove}><Trash2 className="size-4" aria-hidden />{t('حذف المادة', 'Delete')}</Button>}>{subject.name}</Title>
      <Materials subject={subject} />
      <Load q={extra}>{(d) => (
        <div className="grid gap-4 md:grid-cols-2">
          <Panel>
            <h2 className="mb-2 font-bold">{t('المحاضرات', 'Lectures')}</h2>
            {d.lectures!.length ? d.lectures!.map((l) => <p key={l.id} className="flex justify-between border-b border-navy/6 py-2 text-sm"><span>{l.title}</span><span className="text-muted">{fmt.date(l.held_at)}</span></p>) : <Empty>{t('لا توجد محاضرات', 'No lectures')}</Empty>}
            {isLeader && (
              <form onSubmit={addLecture} className="mt-3 flex gap-2">
                <input name="title" required minLength={2} className="input" aria-label={t('عنوان المحاضرة', 'Lecture title')} placeholder={t('عنوان المحاضرة', 'Lecture title')} />
                <Button type="submit" variant="soft" busy={busy}>{t('إضافة', 'Add')}</Button>
              </form>
            )}
          </Panel>
          <Panel>
            <h2 className="mb-2 font-bold">{t('التسجيلات والنصوص', 'Recordings & transcripts')}</h2>
            {d.recordings!.length ? d.recordings!.map((r) => <Link key={r.id} to={`/recordings/${r.id}`} className="flex justify-between border-b border-navy/6 py-2 text-sm"><span>{r.title}</span><span className="text-muted">{r.shared_with_group ? t('مشترك', 'Shared') : t('خاص بك', 'Private')}</span></Link>) : <Empty>{t('لا توجد تسجيلات', 'No recordings')}</Empty>}
          </Panel>
        </div>
      )}</Load>
    </div>
  )
}

export function LibraryPage() {
  const t = useT()
  return <><Title>{t('المكتبة', 'Library')}</Title><Materials /></>
}

interface Material {
  id: string; title: string; description: string | null; category: string; status: string; subject_id: string | null; uploader_id: string | null
  storage_path: string; file_name: string; mime_type: string; size_bytes: number; created_at: string; rejection_reason: string | null
  profiles: { display_name: string } | null
}
const PAGE = 25

function Materials({ subject, review }: { subject?: Subject; review?: boolean }) {
  const { me, group } = useApp()
  const t = useT()
  const categories = useCategories()
  const [filter, setFilter] = useState({ q: '', subject: '', category: '', type: '', sort: 'new', mine: false, fav: false })
  const [limit, setLimit] = useState(PAGE)
  const [uploading, setUploading] = useState(false)
  const set = (patch: Partial<typeof filter>) => { setFilter({ ...filter, ...patch }); setLimit(PAGE) }
  const gid = subject?.group_id ?? group!.group_id
  const subjects = me!.subjects.filter((s) => s.group_id === gid)

  const q = useQuery(async () => {
    const favorites = await must(supabase.from('favorites').select('material_id'))
    let query = supabase.from('materials').select('*, profiles!materials_uploader_id_fkey(display_name)', { count: 'exact' }).eq('group_id', gid)
    if (review) query = query.eq('status', 'pending')
    if (subject) query = query.eq('subject_id', subject.id)
    else if (filter.subject) query = query.eq('subject_id', filter.subject)
    if (filter.category) query = query.eq('category', filter.category)
    if (filter.type) query = query.like('mime_type', filter.type)
    if (filter.q) query = query.ilike('title', `%${filter.q.replace(/[%_\\]/g, '\\$&')}%`)
    if (filter.mine) query = query.eq('uploader_id', me!.userId)
    if (filter.fav) query = query.in('id', favorites!.map((f) => f.material_id))
    query = filter.sort === 'title' ? query.order('title') : query.order('created_at', { ascending: filter.sort === 'old' })
    const { data, count, error } = await query.range(0, limit - 1)
    if (error) throw new Error(error.message)
    return { rows: data as unknown as Material[], count: count ?? 0, fav: new Set(favorites!.map((f) => f.material_id)) }
  }, [gid, subject?.id, review, JSON.stringify(filter), limit])

  return (
    <div className="space-y-3">
      {!review && (
        <>
          <div className="flex flex-wrap gap-2">
            <input type="search" value={filter.q} onChange={(e) => set({ q: e.target.value })} className="input min-w-40 flex-1" placeholder={t('ابحث في العناوين', 'Search titles')} aria-label={t('بحث', 'Search')} />
            <Button variant="gold" onClick={() => setUploading(!uploading)}><Upload className="size-4" aria-hidden />{t('رفع ملف', 'Upload')}</Button>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {!subject && <select className="input w-auto" value={filter.subject} onChange={(e) => set({ subject: e.target.value })} aria-label={t('المادة', 'Subject')}><option value="">{t('كل المواد', 'All subjects')}</option>{subjects.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>}
            <select className="input w-auto" value={filter.category} onChange={(e) => set({ category: e.target.value })} aria-label={t('التصنيف', 'Category')}><option value="">{t('كل التصنيفات', 'All categories')}</option>{Object.entries(categories).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
            <select className="input w-auto" value={filter.type} onChange={(e) => set({ type: e.target.value })} aria-label={t('نوع الملف', 'File type')}><option value="">{t('كل الأنواع', 'All types')}</option><option value="application/pdf">PDF</option><option value="%wordprocessingml%">DOCX</option><option value="%presentationml%">PPTX</option><option value="image/%">{t('صور', 'Images')}</option><option value="text/plain">TXT</option></select>
            <select className="input w-auto" value={filter.sort} onChange={(e) => set({ sort: e.target.value })} aria-label={t('الترتيب', 'Sort')}><option value="new">{t('الأحدث', 'Newest')}</option><option value="old">{t('الأقدم', 'Oldest')}</option><option value="title">{t('الاسم', 'Title')}</option></select>
            <label className="flex items-center gap-1.5 text-sm"><input type="checkbox" checked={filter.fav} onChange={(e) => set({ fav: e.target.checked })} />{t('المفضلة', 'Favorites')}</label>
            <label className="flex items-center gap-1.5 text-sm"><input type="checkbox" checked={filter.mine} onChange={(e) => set({ mine: e.target.checked })} />{t('مشاركاتي', 'Mine')}</label>
          </div>
          {uploading && <UploadForm subjects={subjects} fixed={subject?.id} groupId={gid} onDone={() => { setUploading(false); void q.reload() }} />}
        </>
      )}
      <Load q={q}>{(d) => d.rows.length ? (
        <>
          <ul className="divide-y divide-navy/8 rounded-2xl bg-white px-4 shadow-soft">
            {d.rows.map((m) => <Row key={m.id} m={m} fav={d.fav.has(m.id)} subjects={subjects} reload={q.reload} />)}
          </ul>
          {d.count > d.rows.length && <Button variant="soft" className="w-full" onClick={() => setLimit(limit + PAGE)}>{t('عرض المزيد', 'Show more')}</Button>}
        </>
      ) : <Empty>{review ? t('لا يوجد محتوى بانتظار المراجعة.', 'Nothing waiting for review.') : t('لا توجد ملفات.', 'No files.')}</Empty>}</Load>
    </div>
  )
}

function UploadForm({ subjects, fixed, groupId, onDone }: { subjects: Subject[]; fixed?: string; groupId: string; onDone: () => void }) {
  const { me } = useApp()
  const t = useT()
  const categories = useCategories()
  const { busy, run } = useAction()
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const file = f.get('file') as File
    void run(async () => {
      const info = await checkFile(file, MAX_MATERIAL)
      const path = await putFile('materials', `${groupId}/${me!.userId}`, file, info)
      const { error } = await supabase.from('materials').insert({
        group_id: groupId, subject_id: fixed ?? (f.get('subject') || null), title: f.get('title'), description: f.get('description'),
        category: f.get('category'), storage_path: path, file_name: file.name.slice(-200), mime_type: info.mime, size_bytes: file.size,
      })
      if (error) { await supabase.storage.from('materials').remove([path]); throw new Error(error.message) }
      onDone()
    }, t('أُرسل الملف للمراجعة', 'Sent for review'))
  }
  return (
    <Panel>
      <form onSubmit={submit} className="space-y-3">
        <Field label={t('الملف (PDF, DOCX, PPTX, صور, TXT — حتى 20MB)', 'File (PDF, DOCX, PPTX, images, TXT — up to 20MB)')}>{(id) => <input id={id} name="file" type="file" required accept=".pdf,.docx,.pptx,.png,.jpg,.jpeg,.webp,.txt" className="input" />}</Field>
        <Field label={t('العنوان', 'Title')}>{(id) => <input id={id} name="title" required minLength={2} maxLength={160} className="input" />}</Field>
        <Field label={t('الوصف', 'Description')}>{(id) => <textarea id={id} name="description" maxLength={1000} rows={2} className="input" />}</Field>
        <div className="grid gap-3 sm:grid-cols-2">
          {!fixed && <Field label={t('المادة', 'Subject')}>{(id) => <select id={id} name="subject" className="input"><option value="">—</option>{subjects.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>}</Field>}
          <Field label={t('التصنيف', 'Category')}>{(id) => <select id={id} name="category" className="input">{Object.entries(categories).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>}</Field>
        </div>
        <Button type="submit" busy={busy}>{t('إرسال للمراجعة', 'Submit for review')}</Button>
      </form>
    </Panel>
  )
}

function Row({ m, fav, subjects, reload }: { m: Material; fav: boolean; subjects: Subject[]; reload: () => void }) {
  const { me, isLeader } = useApp()
  const t = useT()
  const fmt = useFormat()
  const categories = useCategories()
  const { busy, run } = useAction()
  const { confirm, ask } = useFeedback()
  const [editing, setEditing] = useState(false)
  const mine = m.uploader_id === me!.userId
  const openable = isLeader || m.status === 'approved' || (mine && (m.status === 'pending' || m.status === 'rejected'))
  const status: Record<string, [string, string]> = {
    pending: [t('بانتظار الموافقة', 'Pending'), 'bg-gold/15 text-amber-800'], approved: [t('معتمد', 'Approved'), 'bg-forest/10 text-forest'],
    rejected: [t('مرفوض', 'Rejected'), 'bg-red-50 text-red-700'], locked: [t('مغلق', 'Locked'), 'bg-navy/10 text-navy'], archived: [t('مؤرشف', 'Archived'), 'bg-navy/10 text-muted'],
  }
  const open = (download: boolean) => run(async () => {
    const win = download ? null : window.open('', '_blank')
    try {
      const url = await signedUrl('materials', m.storage_path, download ? m.file_name : undefined)
      if (win) { win.opener = null; win.location.href = url } else location.assign(url)
    } catch (e) { win?.close(); throw e }
  })
  const review = async (action: string) => {
    const reason = action === 'reject' ? await ask({ title: t('رفض الملف', 'Reject file'), label: t('سبب الرفض', 'Reason'), ok: t('رفض', 'Reject') }) : null
    if (action === 'reject' && !reason?.trim()) return
    if (await run(() => must(supabase.rpc('review_material', { p_id: m.id, p_action: action, p_reason: reason })), t('تم', 'Done'))) reload()
  }
  const remove = async () => {
    if (!(await confirm({ title: t('حذف الملف نهائيًا؟', 'Delete this file permanently?'), body: m.title, ok: t('حذف', 'Delete'), danger: true }))) return
    await run(async () => {
      await must(supabase.storage.from('materials').remove([m.storage_path]))
      await must(supabase.from('materials').delete().eq('id', m.id))
      reload()
    })
  }
  const favorite = () => run(async () => {
    await must(fav ? supabase.from('favorites').delete().eq('material_id', m.id) : supabase.from('favorites').insert({ material_id: m.id }))
    reload()
  })
  const report = async () => {
    const reason = await ask({ title: t('الإبلاغ عن ملف', 'Report file'), label: t('ما المشكلة؟', 'What is wrong?'), ok: t('إرسال', 'Send') })
    if (reason) await run(() => must(supabase.from('reports').insert({ group_id: subjectsGroup, target_type: 'material', target_id: m.id, reason })), t('وصل البلاغ للمشرف', 'Report sent'))
  }
  const subjectsGroup = m.storage_path.split('/')[0]
  const save = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    void run(async () => {
      await must(supabase.from('materials').update({ title: f.get('title'), description: f.get('description'), subject_id: f.get('subject') || null }).eq('id', m.id))
      setEditing(false)
      reload()
    }, t('تم الحفظ', 'Saved'))
  }
  const Act = ({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) =>
    <Button variant="ghost" className="!min-h-10 !px-2.5" onClick={onClick} disabled={busy} aria-label={label} title={label}>{children}</Button>

  return (
    <li className="py-3">
      <div className="flex flex-wrap items-center gap-2">
        <strong className="min-w-0 break-words">{m.title}</strong>
        <span className="rounded-full bg-navy/6 px-2 py-0.5 text-xs">{categories[m.category as keyof typeof categories]}</span>
        {(m.status !== 'approved' || mine) && <span className={`rounded-full px-2 py-0.5 text-xs ${status[m.status][1]}`}>{status[m.status][0]}</span>}
      </div>
      {m.description && <p className="mt-1 text-sm">{m.description}</p>}
      <p className="mt-1 text-xs text-muted">{m.profiles?.display_name ?? t('عضو سابق', 'Former member')} · {fmt.date(m.created_at)} · {m.file_name.split('.').pop()?.toUpperCase()} · {fmt.size(m.size_bytes)}</p>
      {m.status === 'rejected' && m.rejection_reason && <p className="mt-1 text-sm text-red-700">{t('سبب الرفض', 'Reason')}: {m.rejection_reason}</p>}
      <div className="mt-1 flex flex-wrap">
        {openable && <><Act label={t('عرض', 'View')} onClick={() => open(false)}><Eye className="size-4" /></Act><Act label={t('تحميل', 'Download')} onClick={() => open(true)}><Download className="size-4" /></Act></>}
        <Act label={t('المفضلة', 'Favorite')} onClick={favorite}><Star className={`size-4 ${fav ? 'fill-gold text-gold' : ''}`} /></Act>
        <Act label={t('إبلاغ', 'Report')} onClick={report}><Flag className="size-4" /></Act>
        {isLeader && ['pending', 'rejected', 'archived'].includes(m.status) && <Button variant="soft" onClick={() => review('approve')} disabled={busy}><Check className="size-4" />{t('قبول', 'Approve')}</Button>}
        {isLeader && m.status === 'pending' && <Button variant="danger" className="ms-2" onClick={() => review('reject')} disabled={busy}><X className="size-4" />{t('رفض', 'Reject')}</Button>}
        {isLeader && m.status === 'approved' && <Act label={t('قفل', 'Lock')} onClick={() => review('lock')}><Lock className="size-4" /></Act>}
        {isLeader && m.status === 'locked' && <Act label={t('إعادة فتح', 'Unlock')} onClick={() => review('unlock')}><LockOpen className="size-4" /></Act>}
        {isLeader && m.status !== 'archived' && m.status !== 'pending' && <Act label={t('أرشفة', 'Archive')} onClick={() => review('archive')}><Archive className="size-4" /></Act>}
        {(isLeader || (mine && m.status === 'pending')) && <Act label={t('تعديل', 'Edit')} onClick={() => setEditing(!editing)}><Pencil className="size-4" /></Act>}
        {(isLeader || (mine && ['pending', 'rejected'].includes(m.status))) && <Act label={t('حذف', 'Delete')} onClick={remove}><Trash2 className="size-4 text-red-600" /></Act>}
      </div>
      {editing && (
        <form onSubmit={save} className="mt-2 space-y-2">
          <input name="title" className="input" defaultValue={m.title} required minLength={2} aria-label={t('العنوان', 'Title')} />
          <input name="description" className="input" defaultValue={m.description ?? ''} aria-label={t('الوصف', 'Description')} />
          <select name="subject" className="input" defaultValue={m.subject_id ?? ''} aria-label={t('المادة', 'Subject')}><option value="">—</option>{subjects.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
          <Button type="submit" busy={busy}>{t('حفظ', 'Save')}</Button>
        </form>
      )}
    </li>
  )
}

export function Review() {
  const t = useT()
  const { isLeader } = useApp()
  if (!isLeader) return <Empty>{t('هذه الصفحة لليدر فقط.', 'Leaders only.')}</Empty>
  return <><Title>{t('مراجعة المحتوى', 'Review queue')}</Title><Materials review /></>
}
