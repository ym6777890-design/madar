import { createContext, useCallback, useContext, useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type FormEvent, type ReactNode } from 'react'
import { Inbox, Loader2, TriangleAlert, WifiOff } from 'lucide-react'
import { useT } from '../lib/i18n'
import { useApp } from '../lib/app'
import { signedUrl } from '../lib/supabase'

type Variant = 'primary' | 'gold' | 'ghost' | 'danger' | 'soft'
const VARIANTS: Record<Variant, string> = {
  primary: 'bg-navy text-white hover:bg-navy-700',
  gold: 'bg-gold text-navy hover:brightness-105',
  soft: 'bg-navy/6 text-navy hover:bg-navy/10',
  ghost: 'text-navy hover:bg-navy/6',
  danger: 'bg-red-50 text-red-700 hover:bg-red-100',
}

export function Button({ variant = 'primary', busy, className = '', children, type = 'button', ...rest }:
  ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; busy?: boolean }) {
  return (
    <button type={type} {...rest} disabled={rest.disabled || busy}
      className={`inline-flex min-h-11 items-center justify-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold transition disabled:cursor-not-allowed disabled:opacity-45 ${VARIANTS[variant]} ${className}`}>
      {busy && <Loader2 className="size-4 animate-spin" aria-hidden />}
      {children}
    </button>
  )
}

export function Field({ label, children }: { label: string; children: (id: string) => ReactNode }) {
  const id = useId()
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block text-sm font-medium">{label}</label>
      {children(id)}
    </div>
  )
}

export function Title({ children, actions, hint }: { children: ReactNode; actions?: ReactNode; hint?: ReactNode }) {
  return (
    <header className="mb-5 flex flex-wrap items-center justify-between gap-3">
      <div>
        <h1 className="text-2xl font-bold">{children}</h1>
        {hint && <p className="mt-1 text-sm text-muted">{hint}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </header>
  )
}

export const Panel = ({ children, className = '' }: { children: ReactNode; className?: string }) => (
  <section className={`rounded-2xl bg-white p-4 shadow-soft ${className}`}>{children}</section>
)

export function Empty({ children, icon }: { children: ReactNode; icon?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2 px-4 py-8 text-center text-sm text-muted">
      {icon ?? <Inbox className="size-8 opacity-50" aria-hidden />}
      {children}
    </div>
  )
}

export const Skeleton = ({ rows = 3 }: { rows?: number }) => (
  <div className="space-y-2" role="status" aria-label="loading">
    {Array.from({ length: rows }, (_, i) => <div key={i} className="h-14 animate-pulse rounded-xl bg-navy/6" />)}
  </div>
)

export function ErrorBox({ message, retry }: { message: string; retry?: () => void }) {
  const t = useT()
  return (
    <div role="alert" className="flex flex-wrap items-center gap-3 rounded-xl bg-red-50 p-4 text-sm text-red-800">
      <TriangleAlert className="size-5 shrink-0" aria-hidden />
      <span className="flex-1">{friendly(message, t)}</span>
      {retry && <Button variant="danger" onClick={retry}>{t('إعادة المحاولة', 'Retry')}</Button>}
    </div>
  )
}

/** Loading, error and empty states around a list query. */
export function Load<T>({ q, empty, children }: {
  q: { data?: T; error?: string; loading: boolean; reload: () => void }; empty?: ReactNode; children: (d: T) => ReactNode
}) {
  if (q.loading) return <Skeleton />
  if (q.data === undefined) return <ErrorBox message={q.error ?? ''} retry={q.reload} />
  if (empty && Array.isArray(q.data) && !q.data.length) return <Empty>{empty}</Empty>
  return <>{children(q.data)}</>
}

export function friendly(message: string, t: (a: string, e: string) => string) {
  if (/rate_limit/.test(message)) return t('محاولات كثيرة، انتظر قليلًا ثم حاول مرة أخرى.', 'Too many attempts, please wait a moment.')
  if (/Failed to fetch|NetworkError|network|Load failed/i.test(message)) return t('تعذر الاتصال بالخادم. تحقق من الإنترنت.', 'Could not reach the server. Check your connection.')
  if (/forbidden|row-level security|permission denied/i.test(message)) return t('ليست لديك صلاحية لهذا الإجراء.', 'You are not allowed to do this.')
  return message
}

export function OnlineOnly({ children }: { children: ReactNode }) {
  const { online } = useApp()
  const t = useT()
  if (online) return <>{children}</>
  return (
    <Empty icon={<WifiOff className="size-8" aria-hidden />}>
      <p className="font-semibold text-navy">{t('هذه الصفحة تحتاج إلى الإنترنت', 'This page needs a connection')}</p>
      <p>{t('يمكنك الآن تسجيل المحاضرات ومشاهدة تسجيلاتك المحفوظة على الجهاز.', 'You can still record lectures and open recordings saved on this device.')}</p>
    </Empty>
  )
}

// ---------------- toasts and confirm dialog
interface Feedback {
  toast: (message: string, bad?: boolean) => void
  confirm: (o: { title: string; body?: ReactNode; ok: string; danger?: boolean }) => Promise<boolean>
  ask: (o: { title: string; label: string; ok: string }) => Promise<string | null>
}
const Ctx = createContext<Feedback>(null!)
export const useFeedback = () => useContext(Ctx)

export function FeedbackProvider({ children }: { children: ReactNode }) {
  const t = useT()
  const [toasts, setToasts] = useState<{ id: number; message: string; bad: boolean }[]>([])
  const [dialog, setDialog] = useState<{ title: string; body?: ReactNode; ok: string; danger?: boolean; label?: string; done: (v: string | null) => void } | null>(null)
  const ref = useRef<HTMLDialogElement>(null)

  const toast = useCallback((message: string, bad = false) => {
    const id = Date.now() + Math.random()
    setToasts((l) => [...l, { id, message, bad }])
    setTimeout(() => setToasts((l) => l.filter((x) => x.id !== id)), 5000)
  }, [])
  const open = useCallback((o: Omit<NonNullable<typeof dialog>, 'done'>) =>
    new Promise<string | null>((done) => setDialog({ ...o, done })), [])

  useEffect(() => { if (dialog) ref.current?.showModal() }, [dialog])
  const close = (v: string | null) => { dialog?.done(v); setDialog(null) }

  return (
    <Ctx.Provider value={{
      toast,
      confirm: async (o) => (await open(o)) !== null,
      ask: (o) => open(o),
    }}>
      {children}
      {dialog && (
        <dialog ref={ref} onCancel={() => close(null)} className="m-auto w-[min(92vw,26rem)] rounded-2xl bg-white p-5 text-navy shadow-xl backdrop:bg-navy/40">
          <form onSubmit={(e: FormEvent<HTMLFormElement>) => { e.preventDefault(); close(String(new FormData(e.currentTarget).get('value') ?? '')) }} className="space-y-3">
            <h2 className="text-lg font-bold">{dialog.title}</h2>
            {dialog.body && <div className="text-sm leading-relaxed text-muted">{dialog.body}</div>}
            {dialog.label && <label className="block text-sm font-medium">{dialog.label}<textarea name="value" required rows={3} className="input mt-1" /></label>}
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => close(null)}>{t('إلغاء', 'Cancel')}</Button>
              <Button type="submit" variant={dialog.danger ? 'danger' : 'primary'}>{dialog.ok}</Button>
            </div>
          </form>
        </dialog>
      )}
      <div aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-20 z-50 flex flex-col items-center gap-2 px-4 lg:bottom-6">
        {toasts.map((x) => <div key={x.id} className={`rounded-xl px-4 py-2 text-sm font-medium text-white shadow-lg ${x.bad ? 'bg-red-700' : 'bg-forest'}`}>{x.message}</div>)}
      </div>
    </Ctx.Provider>
  )
}

/** Runs an action, shows the outcome, and returns whether it succeeded. */
export function useAction() {
  const { toast } = useFeedback()
  const t = useT()
  const [busy, setBusy] = useState(false)
  const run = async (fn: () => Promise<unknown>, success?: string) => {
    setBusy(true)
    try {
      await fn()
      if (success) toast(success)
      return true
    } catch (e) {
      toast(friendly((e as Error).message, t), true)
      return false
    } finally {
      setBusy(false)
    }
  }
  return { busy, run }
}

export function Avatar({ path, name, size = 40 }: { path?: string | null; name?: string | null; size?: number }) {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    setUrl(null)
    if (path) signedUrl('avatars', path).then(setUrl).catch(() => {})
  }, [path])
  const style = { width: size, height: size, fontSize: size * 0.42 }
  return url
    ? <img src={url} alt="" style={style} className="shrink-0 rounded-full object-cover" />
    : <span style={style} className="grid shrink-0 place-items-center rounded-full bg-forest/15 font-bold text-forest" aria-hidden>{name?.trim()[0] ?? '؟'}</span>
}

export const Logo = ({ className = 'h-9', dark }: { className?: string; dark?: boolean }) => (
  <img src={import.meta.env.BASE_URL + (dark ? 'logo-dark.svg' : 'logo.svg')} alt="مدار MADAR" className={className} />
)
