import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { Download, FileText, Play, RefreshCw, Share2, Sparkles, Trash2, Upload } from 'lucide-react'
import { supabase, must, invoke, signedUrl } from '../lib/supabase'
import { useApp, useQuery } from '../lib/app'
import { clock, useFormat, useT } from '../lib/i18n'
import { Button, Empty, ErrorBox, Panel, Skeleton, Title, useAction, useFeedback } from '../components/ui'
import { deleteLocal, partBlob, patchRecording, type LocalRecording } from '../recorder/db'
import { useLocalRecordings, useSync } from '../recorder/useSync'
import { getPrefs } from '../recorder/prefs'
import { askCloudConsent } from './Record'

interface Remote {
  id: string; owner_id: string; title: string; recorded_at: string; duration_ms: number; size_bytes: number; status: string
  subject_id: string | null; shared_with_group: boolean; audio_deleted_at: string | null; cloud_consent_at: string | null
}

function useStatus() {
  const t = useT()
  const { online } = useApp()
  return (local?: LocalRecording, remote?: Remote): [string, string] => {
    const state = remote?.status === 'done' ? 'done' : remote?.status === 'failed' ? 'failed' : local?.state ?? remote?.status
    switch (state) {
      case 'recording': return [t('جاري التسجيل', 'Recording'), 'text-red-600']
      case 'uploading': return [t('جاري الرفع', 'Uploading'), 'text-amber-700']
      case 'queued': case 'transcribing': return [t('جاري التفريغ بالذكاء الاصطناعي', 'Transcribing'), 'text-amber-700']
      case 'done': return [t('اكتمل التفريغ', 'Transcript ready'), 'text-forest']
      case 'failed': return [t('فشل — يمكن إعادة المحاولة', 'Failed — you can retry'), 'text-red-700']
      case 'uploaded': return [t('مرفوع بدون تفريغ', 'Uploaded, not transcribed'), 'text-muted']
      default:
        if (!local?.cloudConsentAt) return [t('محفوظ على الجهاز', 'Saved on this device'), 'text-navy']
        return online ? [t('جاهز للرفع', 'Ready to upload'), 'text-navy'] : [t('في انتظار الإنترنت', 'Waiting for internet'), 'text-muted']
    }
  }
}

function useMerged() {
  const { online, me } = useApp()
  const local = useLocalRecordings()
  const states = local?.map((l) => l.id + l.state).join()
  const remote = useQuery(async () => online
    ? (await must(supabase.from('lecture_recordings').select('*').order('recorded_at', { ascending: false }).limit(100))) as Remote[]
    : [], [online, states])
  if (local === null) return null
  const map = new Map<string, { local?: LocalRecording; remote?: Remote }>()
  for (const r of remote.data ?? []) map.set(r.id, { remote: r })
  for (const l of local) map.set(l.id, { ...map.get(l.id), local: l })
  return [...map].map(([id, v]) => ({
    id, ...v,
    title: v.remote?.title ?? v.local!.title,
    date: v.local?.recordedAt ?? v.remote!.recorded_at,
    duration: v.local?.durationMs ?? v.remote!.duration_ms,
    size: v.local?.sizeBytes ?? v.remote!.size_bytes,
    subjectId: v.local?.subjectId ?? v.remote?.subject_id ?? null,
    mine: !!v.local || v.remote!.owner_id === me!.userId,
  })).sort((a, b) => b.date.localeCompare(a.date))
}

export function RecordingList({ limit }: { limit?: number }) {
  const items = useMerged()
  const { me } = useApp()
  const t = useT()
  const fmt = useFormat()
  const status = useStatus()
  if (!items) return <Skeleton />
  if (!items.length) return <Empty>{t('لا توجد تسجيلات بعد.', 'No recordings yet.')}</Empty>
  return (
    <ul className="divide-y divide-navy/8 rounded-2xl bg-white px-4 shadow-soft">
      {items.slice(0, limit).map((r) => {
        const [label, color] = status(r.local, r.remote)
        return (
          <li key={r.id}>
            <Link to={`/recordings/${r.id}`} className="block py-3">
              <strong>{r.title}</strong>
              <span className="mt-0.5 flex flex-wrap gap-x-3 text-xs text-muted">
                <span>{me!.subjects.find((s) => s.id === r.subjectId)?.name}</span>
                <span>{fmt.date(r.date)} {fmt.time(r.date)}</span><span dir="ltr">{clock(r.duration)}</span><span>{fmt.size(r.size)}</span>
                <span className={`font-semibold ${color}`}>{label}</span>
                {!r.mine && <span>{t('مشاركة من زميل', 'Shared by a member')}</span>}
              </span>
            </Link>
          </li>
        )
      })}
    </ul>
  )
}

export function Recordings() {
  const t = useT()
  return (
    <>
      <Title actions={<Link to="/record" className="text-sm font-semibold text-forest">{t('تسجيل جديد', 'New recording')}</Link>}>{t('تسجيلاتي', 'Recordings')}</Title>
      <RecordingList />
    </>
  )
}

interface Segment { id: string; start_ms: number; text: string; original_text: string; unclear: boolean; part_idx: number }
interface Summary { kind: string; content: { items: { title: string; text: string; options: string[]; answer: number; start_ms: number }[] }; model: string }
interface Source { url: string; offsetMs: number; durationMs: number; local: boolean }

export function RecordingDetail() {
  const { id = '' } = useParams()
  const { online, me, group } = useApp()
  const t = useT()
  const fmt = useFormat()
  const status = useStatus()
  const nav = useNavigate()
  const { busy, run } = useAction()
  const { confirm, toast } = useFeedback()
  const { sync } = useSync()
  const locals = useLocalRecordings()
  const local = locals?.find((l) => l.id === id)

  const q = useQuery(async () => {
    if (!online) return { remote: null, segments: [] as Segment[], summaries: [] as Summary[], parts: [], error: null }
    const [remote, segments, summaries, parts, jobs] = await Promise.all([
      must(supabase.from('lecture_recordings').select('*').eq('id', id).maybeSingle()),
      must(supabase.from('transcript_segments').select('*').eq('recording_id', id).order('start_ms').limit(10000)),
      must(supabase.from('ai_summaries').select('*').eq('recording_id', id)),
      must(supabase.from('recording_parts').select('*').eq('recording_id', id).order('idx')),
      must(supabase.from('transcription_jobs').select('last_error').eq('recording_id', id).eq('status', 'failed').limit(1)),
    ])
    return { remote: remote as Remote | null, segments: segments as Segment[], summaries: summaries as Summary[], parts: parts!, error: jobs?.[0]?.last_error ?? null }
  }, [id, online])

  const remote = q.data?.remote ?? undefined
  const mine = !!local || remote?.owner_id === me!.userId

  // poll while the server is working
  useEffect(() => {
    if (!online || !['queued', 'transcribing'].includes(remote?.status ?? '')) return
    const timer = setInterval(() => void q.reload(), 6000)
    return () => clearInterval(timer)
  }, [online, remote?.status, q.reload])

  // ---- audio: the device copy first, otherwise short-lived signed URLs
  const [sources, setSources] = useState<Source[]>([])
  const [part, setPart] = useState(0)
  const player = useRef<HTMLAudioElement>(null)
  const pending = useRef<number | null>(null)

  const loadAudio = async (): Promise<Source[]> => {
    if (sources.length) return sources
    let list: Source[] = []
    if (local) {
      for (const p of local.parts) {
        const blob = await partBlob(id, p.idx, local.mimeType)
        if (blob) list.push({ url: URL.createObjectURL(blob), offsetMs: p.offsetMs, durationMs: p.durationMs, local: true })
      }
    } else if (q.data?.parts.length && !remote?.audio_deleted_at) {
      list = await Promise.all(q.data.parts.map(async (p) => ({ url: await signedUrl('recordings', p.storage_path), offsetMs: p.offset_ms, durationMs: p.duration_ms, local: false })))
    }
    setSources(list)
    return list
  }
  useEffect(() => () => sources.forEach((s) => s.local && URL.revokeObjectURL(s.url)), [sources])

  const seek = (ms: number) => run(async () => {
    const list = await loadAudio()
    if (!list.length) throw new Error(t('الصوت غير متاح.', 'Audio not available.'))
    let index = 0
    list.forEach((s, i) => { if (ms >= s.offsetMs) index = i })
    const at = (ms - list[index].offsetMs) / 1000
    if (player.current && index === part && sources.length) { player.current.currentTime = at; void player.current.play() }
    else { pending.current = at; setPart(index) }
  })
  const onReady = () => {
    if (pending.current === null || !player.current) return
    player.current.currentTime = pending.current
    pending.current = null
    void player.current.play().catch(() => {})
  }

  // the device copy never waits for the network
  if (locals === null || (q.loading && !local)) return <Skeleton />
  if (!local && !remote) return q.error ? <ErrorBox message={q.error} retry={q.reload} /> : <Empty>{t('التسجيل غير موجود أو ليس متاحًا لك.', 'Recording not found or not available to you.')}</Empty>

  const title = remote?.title ?? local!.title
  const [label, color] = status(local, remote)
  const segments = q.data?.segments ?? []
  const summaries = q.data?.summaries ?? []

  const upload = async () => {
    if (!local) return
    if (!local.cloudConsentAt) {
      if (!(await askCloudConsent(confirm, t))) return
      await patchRecording(id, { cloudConsentAt: getPrefs().consentAt ?? new Date().toISOString() })
    }
    await run(async () => {
      if (remote?.status === 'failed') await must(supabase.rpc('retry_transcription', { p_recording: id }))
      if (local.state === 'done' || local.state === 'failed') await patchRecording(id, { state: 'saved', parts: local.parts })
      await sync(id)
      await q.reload()
    })
  }
  const retryRemote = () => run(async () => {
    await must(supabase.rpc('retry_transcription', { p_recording: id }))
    const code = await invoke('transcribe', { recording_id: id })
    await q.reload()
    if (code) throw new Error(code === 'not_configured' || code === 'not_deployed' ? t('خدمة التفريغ لم تُضبط بعد.', 'Transcription is not set up yet.') : code)
  })

  const download = () => run(async () => {
    const list = await loadAudio()
    if (!list.length) throw new Error(t('الصوت غير متاح.', 'Audio not available.'))
    const ext = list[0].local && local!.mimeType === 'audio/mp4' ? 'm4a' : 'webm'
    for (const [i, s] of list.entries()) {
      const blob = await (await fetch(s.url)).blob()
      save(blob, `${title}${list.length > 1 ? ` (${i + 1})` : ''}.${blob.type.includes('mp4') ? 'm4a' : ext}`)
    }
  })
  const exportTxt = () => save(new Blob(['﻿' + `${title}\n\n` + segments.map((s) => `[${clock(s.start_ms)}] ${s.text}`).join('\n')], { type: 'text/plain;charset=utf-8' }), `${title}.txt`)

  const share = async (on: boolean) => {
    if (on && !(await confirm({
      title: t('مشاركة مع المجموعة؟', 'Share with the group?'), ok: t('أؤكد وأشارك', 'Confirm and share'),
      body: t(`سيتمكن أعضاء «${group?.name}» من سماع التسجيل وقراءة النص. أؤكد أن الدكتور يسمح بمشاركته وليس بتسجيله فقط.`, `Members of “${group?.name}” will be able to listen and read the transcript. I confirm the lecturer allows sharing it, not only recording it.`),
    }))) return
    await run(async () => { await must(supabase.rpc('set_recording_shared', { p_id: id, p_shared: on })); await q.reload() }, on ? t('تمت المشاركة', 'Shared') : t('أصبح خاصًا', 'Now private'))
  }

  const removeCloudAudio = async () => {
    const paths = q.data!.parts.map((p) => p.storage_path as string)
    await must(supabase.storage.from('recordings').remove(paths))
    await must(supabase.from('lecture_recordings').update({ audio_deleted_at: new Date().toISOString() }).eq('id', id))
  }
  const destroy = async (what: 'local' | 'cloudAudio' | 'transcript' | 'all') => {
    const text = {
      local: [t('حذف النسخة من هذا الجهاز؟', 'Delete the copy on this device?'), remote && !remote.audio_deleted_at && local?.parts.every((p) => p.uploaded) ? t('تبقى النسخة السحابية.', 'The cloud copy stays.') : t('لا توجد نسخة سحابية كاملة: سيضيع الصوت نهائيًا.', 'There is no complete cloud copy: the audio will be lost for good.')],
      cloudAudio: [t('حذف الصوت من السحابة؟', 'Delete the cloud audio?'), t('يبقى النص المفرغ، وتبقى نسخة الجهاز إن وُجدت.', 'The transcript stays, and so does the device copy if any.')],
      transcript: [t('حذف النص المفرغ؟', 'Delete the transcript?'), t('يُحذف النص والملخصات. الصوت لا يتأثر.', 'The text and summaries are deleted. Audio is not affected.')],
      all: [t('حذف التسجيل بالكامل؟', 'Delete the whole recording?'), t('يُحذف الصوت من الجهاز والسحابة مع النص والملخصات، ولا يمكن التراجع.', 'Audio on this device and in the cloud, transcript and summaries are all deleted. This cannot be undone.')],
    }[what]
    if (!(await confirm({ title: text[0], body: text[1], ok: t('حذف', 'Delete'), danger: true }))) return
    if ((what === 'cloudAudio' || what === 'transcript' || (what === 'all' && remote)) && !navigator.onLine)
      return toast(t('يلزم الإنترنت لحذف النسخة السحابية.', 'You need a connection to delete the cloud copy.'), true)
    await run(async () => {
      if (what === 'transcript') { await must(supabase.rpc('delete_transcript', { p_recording: id })); if (local) await patchRecording(id, { cloudConsentAt: null, state: 'saved' }) }
      if (what === 'cloudAudio') { await removeCloudAudio(); if (local) await patchRecording(id, { cloudConsentAt: null, parts: local.parts.map((p) => ({ ...p, uploaded: false })) }) }
      if (what === 'all' && remote) { await removeCloudAudio(); await must(supabase.from('lecture_recordings').delete().eq('id', id)) }
      if (what === 'local' || what === 'all') { await deleteLocal(id); setSources([]) }
      if (what === 'all') nav('/recordings', { replace: true })
      else await q.reload()
    }, t('تم الحذف', 'Deleted'))
  }

  const hasAudio = !!local || (!!q.data?.parts.length && !remote?.audio_deleted_at)
  return (
    <div className="space-y-4">
      <div className="no-print">
        <Title hint={<>{me!.subjects.find((s) => s.id === (local?.subjectId ?? remote?.subject_id))?.name} · {fmt.date(local?.recordedAt ?? remote!.recorded_at)} · <span dir="ltr">{clock(local?.durationMs ?? remote!.duration_ms)}</span> · {fmt.size(local?.sizeBytes ?? remote!.size_bytes)}</>}>{title}</Title>
        <p className={`font-semibold ${color}`} role="status">{label}</p>
        {(local?.error && local.state === 'failed') || q.data?.error ? <p className="mt-1 text-xs text-red-700" dir="ltr">{q.data?.error ?? local?.error}</p> : null}
      </div>

      <Panel className="no-print space-y-3">
        {sources.length > 0 && (
          <>
            <audio ref={player} className="w-full" controls src={sources[part]?.url} onLoadedMetadata={onReady} onEnded={() => { if (part + 1 < sources.length) { pending.current = 0; setPart(part + 1) } }} />
            {sources.length > 1 && <p className="text-xs text-muted">{t(`الجزء ${part + 1} من ${sources.length}`, `Part ${part + 1} of ${sources.length}`)}</p>}
          </>
        )}
        <div className="flex flex-wrap gap-2">
          {hasAudio && <><Button onClick={() => seek(0)} busy={busy}><Play className="size-4" />{t('تشغيل', 'Play')}</Button><Button variant="soft" onClick={download}><Download className="size-4" />{t('تنزيل الصوت', 'Download audio')}</Button></>}
          {local && local.state !== 'recording' && remote?.status !== 'done' && !['queued', 'transcribing'].includes(remote?.status ?? '') && (
            <Button variant="gold" onClick={upload} disabled={!online} busy={busy}><Upload className="size-4" />{remote?.status === 'failed' || local.state === 'failed' ? t('إعادة المحاولة', 'Retry') : t('رفع وتفريغ', 'Upload & transcribe')}</Button>
          )}
          {!local && mine && remote?.status === 'failed' && <Button variant="gold" onClick={retryRemote} busy={busy}><RefreshCw className="size-4" />{t('إعادة المحاولة', 'Retry')}</Button>}
          {local && ['queued', 'transcribing'].includes(remote?.status ?? '') && <Button variant="soft" busy={busy} onClick={() => run(async () => { await invoke('transcribe', { recording_id: id }); await q.reload() })}><RefreshCw className="size-4" />{t('تحديث', 'Refresh')}</Button>}
          {mine && remote && <Button variant="soft" onClick={() => share(!remote.shared_with_group)}><Share2 className="size-4" />{remote.shared_with_group ? t('إلغاء المشاركة', 'Stop sharing') : t('مشاركة مع المجموعة', 'Share with group')}</Button>}
        </div>
      </Panel>

      {segments.length > 0 && <Transcript segments={segments} mine={mine} title={title} seek={seek} reload={q.reload} onTxt={exportTxt} />}
      {segments.length > 0 && <Study recordingId={id} mine={mine} summaries={summaries} seek={seek} reload={q.reload} />}
      {!online && <p className="text-sm text-muted">{t('النص المفرغ والملخصات تظهر عند الاتصال بالإنترنت.', 'Transcript and summaries appear when you are online.')}</p>}

      {mine && (
        <Panel className="no-print">
          <h2 className="mb-2 font-bold">{t('الحذف', 'Delete')}</h2>
          <div className="flex flex-wrap gap-2">
            {local && <Button variant="soft" onClick={() => destroy('local')}>{t('من هذا الجهاز', 'From this device')}</Button>}
            {remote && !remote.audio_deleted_at && !!q.data?.parts.length && <Button variant="soft" onClick={() => destroy('cloudAudio')}>{t('الصوت من السحابة', 'Cloud audio')}</Button>}
            {segments.length > 0 && <Button variant="soft" onClick={() => destroy('transcript')}>{t('النص المفرغ', 'Transcript')}</Button>}
            <Button variant="danger" onClick={() => destroy('all')}><Trash2 className="size-4" />{t('حذف التسجيل كله', 'Delete everything')}</Button>
          </div>
        </Panel>
      )}
    </div>
  )
}

function save(blob: Blob, name: string) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = name.replace(/[\\/:*?"<>|]/g, '-')
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000)
}

function Transcript({ segments, mine, title, seek, reload, onTxt }: { segments: Segment[]; mine: boolean; title: string; seek: (ms: number) => void; reload: () => void; onTxt: () => void }) {
  const t = useT()
  const { busy, run } = useAction()
  const [editing, setEditing] = useState(false)
  const [original, setOriginal] = useState(false)
  // paragraphs: a new one every few sentences or after a part boundary
  const paragraphs: Segment[][] = []
  for (const s of segments) {
    const last = paragraphs.at(-1)
    if (!last || last.length >= 5 || last[0].part_idx !== s.part_idx) paragraphs.push([s])
    else last.push(s)
  }
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    void run(async () => {
      for (const s of segments) {
        const text = String(f.get(s.id))
        if (text !== s.text) await must(supabase.from('transcript_segments').update({ text }).eq('id', s.id))
      }
      setEditing(false)
      reload()
    }, t('حُفظ التعديل', 'Saved'))
  }
  return (
    <Panel className="print-area">
      <div className="no-print mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 font-bold"><FileText className="size-4 text-gold" />{t('النص المفرغ', 'Transcript')}</h2>
        <div className="flex flex-wrap gap-1">
          {mine && <Button variant="ghost" onClick={() => setEditing(!editing)}>{editing ? t('إلغاء', 'Cancel') : t('تعديل النص', 'Edit')}</Button>}
          <Button variant="ghost" onClick={() => setOriginal(!original)}>{original ? t('النص المعدل', 'Edited') : t('النص الأصلي', 'Original')}</Button>
          <Button variant="ghost" onClick={onTxt}>TXT</Button>
          <Button variant="ghost" onClick={() => window.print()}>PDF</Button>
        </div>
      </div>
      <h1 className="print-only mb-3 text-xl font-bold">{title}</h1>
      {segments.some((s) => s.unclear) && <p className="no-print mb-3 text-xs text-muted"><mark className="unclear">{t('المظلل', 'Highlighted')}</mark> {t('أجزاء غير واضحة: راجعها بالاستماع.', 'parts were unclear: check them by listening.')}</p>}
      {editing ? (
        <form onSubmit={submit} className="space-y-2">
          {segments.map((s) => <label key={s.id} className="flex items-start gap-2"><button type="button" onClick={() => seek(s.start_ms)} dir="ltr" className="mt-2 text-xs text-forest">{clock(s.start_ms)}</button><textarea name={s.id} defaultValue={s.text} rows={2} maxLength={5000} dir="auto" className="input" /></label>)}
          <Button type="submit" busy={busy}>{t('حفظ', 'Save')}</Button>
        </form>
      ) : paragraphs.map((p) => (
        <p key={p[0].id} className="mb-3 leading-loose" dir="auto">
          <button onClick={() => seek(p[0].start_ms)} dir="ltr" className="me-2 rounded bg-forest/10 px-1.5 text-xs font-semibold text-forest">{clock(p[0].start_ms)}</button>
          {p.map((s) => <span key={s.id} onClick={() => seek(s.start_ms)} className={`cursor-pointer ${s.unclear ? 'unclear' : ''}`}>{original ? s.original_text : s.text} </span>)}
        </p>
      ))}
    </Panel>
  )
}

function Study({ recordingId, mine, summaries, seek, reload }: { recordingId: string; mine: boolean; summaries: Summary[]; seek: (ms: number) => void; reload: () => void }) {
  const t = useT()
  const { busy, run } = useAction()
  const kinds: Record<string, string> = {
    summary: t('ملخص المحاضرة', 'Summary'), key_points: t('أهم النقاط', 'Key points'), terms: t('المصطلحات', 'Terms'),
    questions: t('أسئلة مراجعة', 'Review questions'), mcq: t('اختيار من متعدد', 'Multiple choice'), chapters: t('العناوين والفصول', 'Chapters'),
  }
  const [kind, setKind] = useState('summary')
  const current = summaries.find((s) => s.kind === kind)
  const generate = () => run(async () => {
    const code = await invoke('summarize', { recording_id: recordingId, kind })
    const messages: Record<string, string> = {
      not_configured: t('خدمة التلخيص لم تُضبط بعد.', 'The summary service is not set up yet.'),
      not_deployed: t('خدمة التلخيص لم تُنشر بعد.', 'The summary service is not deployed.'),
      rate_limit: 'rate_limit', too_long: t('النص أطول من حد المزود الحالي.', 'The transcript is too long for the current provider.'),
    }
    if (code) throw new Error(messages[code] ?? code)
    reload()
  })
  return (
    <Panel className="no-print">
      <h2 className="mb-1 flex items-center gap-2 font-bold"><Sparkles className="size-4 text-gold" />{t('مساعد المذاكرة', 'Study aids')}</h2>
      <p className="mb-3 text-xs text-muted">{t('محتوى مولّد بالذكاء الاصطناعي من النص؛ قد يخطئ، ولا يحل محل النص الأصلي.', 'AI-generated from the transcript; it can be wrong and does not replace it.')}</p>
      <div className="mb-3 flex flex-wrap gap-1">{Object.entries(kinds).map(([k, v]) => <Button key={k} variant={k === kind ? 'primary' : 'soft'} onClick={() => setKind(k)} aria-pressed={k === kind}>{v}</Button>)}</div>
      {current ? (
        <ol className="space-y-2 text-sm leading-relaxed" dir="auto">
          {current.content.items.map((item, i) => (
            <li key={i} className="border-b border-navy/6 pb-2">
              {kind === 'chapters' && item.start_ms >= 0 && <button onClick={() => seek(item.start_ms)} dir="ltr" className="me-2 text-xs font-semibold text-forest">{clock(item.start_ms)}</button>}
              {item.title && <strong className="block">{item.title}</strong>}
              {kind === 'mcq' || kind === 'questions' ? (
                <>
                  {item.options.length > 0 && <ul className="list-inside list-disc">{item.options.map((o) => <li key={o}>{o}</li>)}</ul>}
                  <details><summary className="cursor-pointer text-forest">{t('الإجابة', 'Answer')}</summary>{item.options[item.answer] && <p className="font-semibold">{item.options[item.answer]}</p>}<p>{item.text}</p></details>
                </>
              ) : <p>{item.text}</p>}
            </li>
          ))}
        </ol>
      ) : <Empty>{t('لم يُولّد بعد.', 'Not generated yet.')}</Empty>}
      {mine && <Button variant="gold" className="mt-3" busy={busy} onClick={generate}>{current ? t('إعادة التوليد', 'Regenerate') : t('توليد', 'Generate')}</Button>}
    </Panel>
  )
}
