import { useEffect, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { Mic, Square, TriangleAlert } from 'lucide-react'
import { useApp } from '../lib/app'
import { clock, useT } from '../lib/i18n'
import { Button, Field, Panel, Title, useFeedback } from '../components/ui'
import { recordingSupported, startRecording, type Session } from '../recorder/recorder'
import { useSync } from '../recorder/useSync'
import { setPrefs, usePrefs } from '../recorder/prefs'
import { RecordingList } from './Recordings'

// One live session for the whole app: leaving this page does not stop it.
let live: { session: Session; title: string } | null = null
export const isRecording = () => !!live

export default function Record() {
  const { me, group } = useApp()
  const t = useT()
  const { toast, confirm } = useFeedback()
  const { sync } = useSync()
  const prefs = usePrefs()
  const [session, setSession] = useState(live?.session ?? null)
  const [permission, setPermission] = useState(false)
  const [starting, setStarting] = useState(false)
  const [error, setError] = useState('')
  const [, tick] = useState(0)
  const [free, setFree] = useState<number | null>(null)
  const subjects = me!.subjects.filter((s) => s.group_id === group?.group_id)

  useEffect(() => {
    void navigator.storage?.estimate?.().then((e) => setFree(Math.max(0, (e.quota ?? 0) - (e.usage ?? 0))))
    if (!session) return
    const id = setInterval(() => tick((n) => n + 1), 200)
    void session.done.then((rec) => {
      live = null
      setSession(null)
      setPermission(false)
      toast(t('حُفظ التسجيل على جهازك', 'Recording saved on this device'))
      if (rec.cloudConsentAt) void sync(rec.id)
    })
    return () => clearInterval(id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session])

  const notice = async () => {
    if (localStorage.getItem('madar.notice')) return true
    const ok = await confirm({
      title: t('أين يُحفظ صوتك؟', 'Where is your audio kept?'), ok: t('فهمت', 'Got it'),
      body: t('يُحفظ التسجيل على هذا الجهاز حتى بدون إنترنت. لا يُرفع إلى خدمة الذكاء الاصطناعي للتفريغ إلا بعد موافقتك، ويمكنك رفعه لاحقًا. مسح بيانات المتصفح يحذف التسجيلات المحلية.',
        'Recordings are kept on this device, even offline. Nothing is sent to the AI transcription service without your consent; you can upload later. Clearing browser data deletes local recordings.'),
    })
    if (ok) localStorage.setItem('madar.notice', '1')
    return ok
  }

  const start = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    if (!permission || !(await notice())) return
    setStarting(true)
    setError('')
    try {
      const title = String(f.get('title')).trim()
      const s = await startRecording({
        ownerId: me!.userId, groupId: group?.group_id ?? null, subjectId: String(f.get('subject') || '') || null, title,
        language: f.get('language') as 'auto', permissionAt: new Date().toISOString(),
        cloudConsentAt: prefs.autoSync ? prefs.consentAt : null,
      }, (kind) => toast(kind === 'storage'
        ? t('امتلأت مساحة التخزين. توقف التسجيل وحُفظ ما سبق.', 'Storage is full. Recording stopped; what was captured is kept.')
        : t('انقطع الميكروفون. حُفظ ما سُجل.', 'The microphone was lost. What was captured is kept.'), true))
      live = { session: s, title }
      setSession(s)
    } catch (err) {
      const name = (err as Error).name
      setError(name === 'NotAllowedError'
        ? t('تم رفض صلاحية الميكروفون. اسمح بها من إعدادات الموقع في المتصفح ثم حاول مجددًا.', 'Microphone permission was denied. Allow it in your browser’s site settings and try again.')
        : name === 'NotFoundError' ? t('لا يوجد ميكروفون متاح.', 'No microphone found.')
        : (err as Error).message === 'unsupported' ? t('هذا المتصفح لا يدعم التسجيل. استخدم إصدارًا حديثًا من Chrome أو Safari.', 'This browser cannot record. Use a recent Chrome or Safari.')
        : t('تعذر بدء التسجيل: ', 'Could not start: ') + (err as Error).message)
    } finally {
      setStarting(false)
    }
  }

  const toggleAuto = async (on: boolean) => {
    if (on && !(await askCloudConsent(confirm, t))) return
    setPrefs({ autoSync: on, consentAt: on ? new Date().toISOString() : null })
  }

  return (
    <div className="space-y-4">
      <Title hint={t('MADAR AI NOTES', 'MADAR AI NOTES')} actions={<Link to="/recordings" className="text-sm font-semibold text-forest">{t('كل التسجيلات', 'All recordings')}</Link>}>{t('تسجيل المحاضرات', 'Record lectures')}</Title>

      {session ? (
        <Panel className="space-y-4 py-8 text-center">
          <p className="flex items-center justify-center gap-2 font-bold text-red-600"><span className="size-3 animate-pulse rounded-full bg-red-600" />{t('جاري التسجيل', 'Recording')}</p>
          <p className="truncate text-muted">{live?.title}</p>
          <p className="text-5xl font-bold tabular-nums" dir="ltr" role="timer">{clock(session.elapsed())}</p>
          <div className="mx-auto h-2 w-56 overflow-hidden rounded-full bg-navy/10" role="meter" aria-label={t('مستوى الصوت', 'Level')} aria-valuenow={Math.round(session.level() * 100)} aria-valuemin={0} aria-valuemax={100}>
            <div className="h-full bg-forest transition-[width]" style={{ width: `${session.level() * 100}%` }} />
          </div>
          <Button variant="danger" className="!px-8 !text-base" onClick={() => void session.stop()}><Square className="size-4 fill-current" aria-hidden />{t('إيقاف وحفظ', 'Stop & save')}</Button>
          <p className="text-xs text-muted">{t('أبقِ هذه الصفحة مفتوحة والشاشة نشطة قدر الإمكان؛ قد يوقف النظام التسجيل في الخلفية أو عند قفل الشاشة.', 'Keep this page open and the screen on; the system may stop recording in the background or when locked.')}</p>
        </Panel>
      ) : (
        <Panel>
          {!recordingSupported() && <p role="alert" className="mb-3 text-sm text-red-700">{t('هذا المتصفح لا يدعم التسجيل.', 'This browser does not support recording.')}</p>}
          <form onSubmit={start} className="space-y-3">
            <Field label={t('عنوان المحاضرة', 'Lecture title')}>{(id) => <input id={id} name="title" required maxLength={160} className="input" />}</Field>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label={t('المادة', 'Subject')}>{(id) => <select id={id} name="subject" className="input"><option value="">—</option>{subjects.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>}</Field>
              <Field label={t('لغة المحاضرة', 'Language')}>{(id) => <select id={id} name="language" className="input"><option value="auto">{t('تلقائي (عربي/إنجليزي)', 'Auto detect')}</option><option value="ar">{t('العربية', 'Arabic')}</option><option value="en">English</option></select>}</Field>
            </div>
            <div role="note" className="flex gap-3 rounded-xl border border-gold/50 bg-gold/10 p-3 text-sm leading-relaxed">
              <TriangleAlert className="size-5 shrink-0 text-amber-700" aria-hidden />
              <p>{t('قبل تسجيل المحاضرة، يجب الحصول على إذن الدكتور والتأكد من أن التسجيل مسموح وفقًا لقواعد الجامعة. احترم خصوصية الدكتور والطلاب الحاضرين.',
                'Before recording, get the lecturer’s permission and make sure university rules allow it. Respect the privacy of the lecturer and the students present.')}</p>
            </div>
            <label className="flex gap-2 text-sm font-semibold">
              <input type="checkbox" className="mt-1 size-4" checked={permission} onChange={(e) => setPermission(e.target.checked)} />
              {t('أؤكد أنني طلبت إذن الدكتور وحصلت على موافقته على التسجيل.', 'I confirm I asked the lecturer and they agreed to being recorded.')}
            </label>
            <label className="flex gap-2 text-sm">
              <input type="checkbox" className="mt-1 size-4" checked={prefs.autoSync} onChange={(e) => void toggleAuto(e.target.checked)} />
              <span>{t('رفع وتفريغ تسجيلاتي تلقائيًا عند توفر الإنترنت (اختياري)', 'Upload and transcribe my recordings automatically when online (optional)')}</span>
            </label>
            <Button type="submit" variant="gold" className="w-full !text-base" busy={starting} disabled={!permission || !recordingSupported()}><Mic className="size-5" aria-hidden />{t('بدء التسجيل', 'Start recording')}</Button>
            {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
            {free !== null && <p className="text-xs text-muted">{t(`المساحة المتاحة تقريبًا: ${Math.floor(free / (15 * 1048576))} ساعة تسجيل`, `Roughly ${Math.floor(free / (15 * 1048576))} hours of space available`)}</p>}
          </form>
        </Panel>
      )}

      <h2 className="font-bold">{t('التسجيلات السابقة', 'Previous recordings')}</h2>
      <RecordingList limit={5} />
    </div>
  )
}

export const askCloudConsent = (confirm: ReturnType<typeof useFeedback>['confirm'], t: (a: string, e: string) => string) =>
  confirm({
    title: t('الموافقة على المعالجة السحابية', 'Consent to cloud processing'),
    ok: t('أوافق على الرفع والتفريغ', 'I agree'),
    body: t('سيُرفع الصوت إلى تخزين خاص بحسابك، ثم يُرسل إلى مزود خارجي للذكاء الاصطناعي لتحويله إلى نص (ويُرسل النص لمزود التلخيص إذا طلبت ملخصًا). لا يراه أعضاء المجموعة ولا الليدر ما لم تشاركه بنفسك. يمكنك حذف النسخة السحابية في أي وقت.',
      'The audio is uploaded to storage private to your account, then sent to a third-party AI provider to be transcribed (the text goes to the summary provider if you ask for a summary). Group members and leaders cannot see it unless you share it. You can delete the cloud copy at any time.'),
  })
