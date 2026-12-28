import { useState, type FormEvent, type ReactNode } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { Languages, Mail } from 'lucide-react'
import { supabase, must } from '../lib/supabase'
import { useApp } from '../lib/app'
import { useLang, useT } from '../lib/i18n'
import { Button, ErrorBox, Field, Logo, useAction, useFeedback } from '../components/ui'
import { uploadAvatar } from '../lib/files'

export const INVITE_KEY = 'madar.invite'

function Shell({ children }: { children: ReactNode }) {
  const { lang, setLang } = useLang()
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-6 px-5 py-8">
      <Logo className="mx-auto h-24" />
      <div className="rounded-3xl bg-white p-6 shadow-soft">{children}</div>
      <button onClick={() => setLang(lang === 'ar' ? 'en' : 'ar')} className="mx-auto flex items-center gap-2 text-sm text-muted">
        <Languages className="size-4" aria-hidden />{lang === 'ar' ? 'English' : 'العربية'}
      </button>
    </main>
  )
}

export function Setup() {
  const t = useT()
  return (
    <Shell>
      <h1 className="mb-2 text-xl font-bold">{t('المنصة تحتاج إلى إعداد', 'Setup required')}</h1>
      <p className="text-sm leading-relaxed text-muted">
        {t('أضف رابط مشروع Supabase والمفتاح العام في ملف .env ثم أعد التشغيل. الخطوات في README.',
          'Add your Supabase project URL and publishable key to .env, then restart. Steps are in the README.')}
      </p>
      <pre dir="ltr" className="mt-3 overflow-x-auto rounded-xl bg-navy p-3 text-xs text-white">{'VITE_SUPABASE_URL=...\nVITE_SUPABASE_ANON_KEY=...'}</pre>
    </Shell>
  )
}

export function Login() {
  const t = useT()
  const [email, setEmail] = useState('')
  const [sent, setSent] = useState(false)
  const { busy, run } = useAction()
  const redirect = location.origin + import.meta.env.BASE_URL
  const magic = (e: FormEvent) => {
    e.preventDefault()
    void run(async () => {
      const { error } = await supabase.auth.signInWithOtp({ email, options: { emailRedirectTo: redirect } })
      if (error) throw error
      setSent(true)
    })
  }
  return (
    <Shell>
      <h1 className="text-center text-xl font-bold">{t('المعرفة تجمعنا', 'Knowledge Connects Us')}</h1>
      <p className="mt-1 mb-5 text-center text-sm text-muted">{t('ادخل إلى مساحة مجموعتك الدراسية', 'Sign in to your study group')}</p>
      <Button className="w-full" busy={busy} onClick={() => run(async () => {
        const { error } = await supabase.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: redirect } })
        if (error) throw error
      })}>
        <span className="grid size-5 place-items-center rounded-full bg-white text-xs font-bold text-navy">G</span>
        {t('المتابعة بحساب Google', 'Continue with Google')}
      </Button>
      <div className="my-4 flex items-center gap-3 text-xs text-muted"><span className="h-px flex-1 bg-navy/10" />{t('أو', 'or')}<span className="h-px flex-1 bg-navy/10" /></div>
      {sent ? (
        <p role="status" className="rounded-xl bg-forest/10 p-4 text-sm text-forest">
          {t(`أرسلنا رابط دخول إلى ${email}. افتحه على هذا الجهاز وفي نفس المتصفح.`, `We sent a sign-in link to ${email}. Open it on this device, in this browser.`)}
        </p>
      ) : (
        <form onSubmit={magic} className="space-y-3">
          <Field label={t('البريد الإلكتروني', 'Email')}>
            {(id) => <input id={id} className="input" dir="ltr" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" />}
          </Field>
          <Button type="submit" variant="soft" className="w-full" busy={busy}><Mail className="size-4" aria-hidden />{t('أرسل رابط الدخول', 'Email me a link')}</Button>
        </form>
      )}
    </Shell>
  )
}

export function ProfileForm({ submit, onDone }: { submit: string; onDone?: () => void }) {
  const { me, reload } = useApp()
  const t = useT()
  const { busy, run } = useAction()
  const [file, setFile] = useState<File | null>(null)
  const save = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const value = (k: string) => String(f.get(k)).trim()
    void run(async () => {
      const avatar_path = file ? await uploadAvatar(me!.userId, file, me!.profile.avatar_path) : me!.profile.avatar_path
      await must(supabase.from('profiles').update({
        display_name: value('name'), university: value('university'), college: value('college'), avatar_path,
      }).eq('id', me!.userId))
      await reload()
      onDone?.()
    }, t('تم الحفظ', 'Saved'))
  }
  const p = me!.profile
  return (
    <form onSubmit={save} className="space-y-3">
      <Field label={t('الاسم الظاهر داخل المنصة', 'Display name')}>{(id) => <input id={id} name="name" className="input" required minLength={2} maxLength={60} defaultValue={p.display_name ?? ''} />}</Field>
      <Field label={t('الجامعة', 'University')}>{(id) => <input id={id} name="university" className="input" required maxLength={120} defaultValue={p.university ?? ''} />}</Field>
      <Field label={t('الكلية', 'College')}>{(id) => <input id={id} name="college" className="input" required maxLength={120} defaultValue={p.college ?? ''} />}</Field>
      <Field label={t('الصورة الشخصية (اختيارية)', 'Photo (optional)')}>{(id) => <input id={id} type="file" accept="image/png,image/jpeg,image/webp" className="input" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />}</Field>
      <Button type="submit" className="w-full" busy={busy}>{submit}</Button>
    </form>
  )
}

export function Onboarding() {
  const t = useT()
  return (
    <Shell>
      <h1 className="mb-4 text-xl font-bold">{t('أكمل بياناتك', 'Complete your profile')}</h1>
      <ProfileForm submit={t('متابعة', 'Continue')} />
    </Shell>
  )
}

/** Signed in but in no group: a Google account alone gives no access to anything. */
export function NoGroup() {
  const { me, reload, signOut, setGroup } = useApp()
  const t = useT()
  const { busy, run } = useAction()
  const { toast } = useFeedback()
  const [code, setCode] = useState(() => localStorage.getItem(INVITE_KEY) ?? '')

  const join = (e: FormEvent) => {
    e.preventDefault()
    const token = code.trim().split('/').pop()!
    void run(async () => {
      const gid = await must(supabase.rpc('accept_invitation', { p_token: token }))
      localStorage.removeItem(INVITE_KEY)
      if (!gid) return toast(t('الدعوة غير صالحة أو انتهت.', 'This invitation is invalid or expired.'), true)
      setGroup(gid as string)
      await reload()
    })
  }
  return (
    <Shell>
      <h1 className="mb-1 text-xl font-bold">{t('انضم إلى مجموعتك', 'Join your group')}</h1>
      <p className="mb-4 text-sm text-muted">{t('اطلب رابط الدعوة من ليدر المجموعة.', 'Ask your group leader for an invitation link.')}</p>
      <form onSubmit={join} className="space-y-3">
        <Field label={t('رابط أو رمز الدعوة', 'Invitation link or code')}>{(id) => <input id={id} dir="ltr" className="input" required value={code} onChange={(e) => setCode(e.target.value)} />}</Field>
        <Button type="submit" className="w-full" busy={busy}>{t('انضمام', 'Join')}</Button>
      </form>
      {me!.isAdmin && <CreateGroup />}
      <button onClick={signOut} className="mt-4 w-full text-sm text-muted">{t('تسجيل الخروج', 'Sign out')} ({me!.email})</button>
    </Shell>
  )
}

export function CreateGroup() {
  const { reload, setGroup } = useApp()
  const t = useT()
  const { busy, run } = useAction()
  const create = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const form = e.currentTarget
    void run(async () => {
      const gid = await must(supabase.rpc('create_group', { p_name: String(new FormData(form).get('name')).trim() }))
      setGroup(gid as string)
      form.reset()
      await reload()
    }, t('تم إنشاء المجموعة', 'Group created'))
  }
  return (
    <form onSubmit={create} className="mt-5 flex gap-2 border-t border-navy/10 pt-4">
      <input name="name" required minLength={2} maxLength={80} className="input" aria-label={t('اسم مجموعة جديدة', 'New group name')} placeholder={t('اسم مجموعة جديدة', 'New group name')} />
      <Button type="submit" variant="gold" busy={busy}>{t('إنشاء', 'Create')}</Button>
    </form>
  )
}

/** /join/:token remembers the invitation across the sign-in redirect. */
export function JoinLink() {
  const { token } = useParams()
  const { me } = useApp()
  const nav = useNavigate()
  const t = useT()
  const [error, setError] = useState('')
  const { busy, run } = useAction()
  const { setGroup, reload } = useApp()
  const accept = () => run(async () => {
    const gid = await must(supabase.rpc('accept_invitation', { p_token: token }))
    localStorage.removeItem(INVITE_KEY)
    if (!gid) return setError(t('الدعوة غير صالحة أو انتهت.', 'This invitation is invalid or expired.'))
    setGroup(gid as string)
    await reload()
    nav('/', { replace: true })
  })
  return (
    <Shell>
      <h1 className="mb-4 text-xl font-bold">{t('دعوة للانضمام إلى مجموعة', 'Group invitation')}</h1>
      {error ? <ErrorBox message={error} /> : <Button className="w-full" busy={busy} onClick={accept} disabled={!me}>{t('قبول الدعوة', 'Accept invitation')}</Button>}
      <Button variant="ghost" className="mt-2 w-full" onClick={() => { localStorage.removeItem(INVITE_KEY); nav('/') }}>{t('الرئيسية', 'Home')}</Button>
    </Shell>
  )
}
