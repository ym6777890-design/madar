import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Copy, Languages, LogOut } from 'lucide-react'
import { supabase, must, invoke } from '../lib/supabase'
import { useApp, useQuery } from '../lib/app'
import { useFormat, useLang, useT } from '../lib/i18n'
import { Avatar, Button, Empty, Load, Panel, Title, useAction, useFeedback } from '../components/ui'
import { listRecordings, deleteLocal } from '../recorder/db'
import { setPrefs, usePrefs } from '../recorder/prefs'
import { CreateGroup, ProfileForm } from './Auth'
import { askCloudConsent } from './Record'

export function ProfilePage() {
  const { me, signOut } = useApp()
  const t = useT()
  const { lang, setLang } = useLang()
  const prefs = usePrefs()
  const { run, busy } = useAction()
  const { confirm, ask } = useFeedback()

  const logout = async () => {
    const unsynced = (await listRecordings(me!.userId)).filter((r) => r.state !== 'done').length
    if (unsynced && !(await confirm({ title: t('تسجيل الخروج؟', 'Sign out?'), ok: t('خروج', 'Sign out'), body: t(`لديك ${unsynced} تسجيل لم يكتمل رفعه. ستبقى على الجهاز وتظهر عند دخولك بنفس الحساب.`, `${unsynced} recording(s) are not fully synced. They stay on this device and return when you sign in again.`) }))) return
    await signOut()
  }
  const destroy = async () => {
    const word = await ask({
      title: t('حذف الحساب نهائيًا', 'Delete account permanently'), ok: t('حذف حسابي', 'Delete my account'),
      label: t('سيُحذف حسابك وتسجيلاتك ونصوصك وصورتك ومحتوى رسائلك وملفاتك غير المعتمدة. الملفات المعتمدة تبقى للمجموعة بدون اسمك. اكتب DELETE للتأكيد.', 'Your account, recordings, transcripts, photo, message contents and unapproved files are deleted. Approved files stay with the group without your name. Type DELETE to confirm.'),
    })
    if (word?.trim() !== 'DELETE') return
    await run(async () => {
      const code = await invoke('delete-account', { confirm: 'DELETE' })
      if (code) throw new Error(code)
      for (const r of await listRecordings(me!.userId)) await deleteLocal(r.id)
      await signOut()
    })
  }
  return (
    <div className="space-y-4">
      <Title hint={me!.email}>{t('حسابي', 'My account')}</Title>
      <Panel><ProfileForm submit={t('حفظ التغييرات', 'Save changes')} /></Panel>
      <Panel className="space-y-3">
        <h2 className="font-bold">{t('الإعدادات', 'Settings')}</h2>
        <label className="flex gap-2 text-sm">
          <input type="checkbox" checked={prefs.autoSync} onChange={async (e) => {
            const on = e.target.checked
            if (on && !(await askCloudConsent(confirm, t))) return
            setPrefs({ autoSync: on, consentAt: on ? new Date().toISOString() : null })
          }} />
          {t('رفع وتفريغ التسجيلات الجديدة تلقائيًا على هذا الجهاز', 'Automatically upload and transcribe new recordings on this device')}
        </label>
        <div className="flex flex-wrap gap-2">
          <Button variant="soft" onClick={() => setLang(lang === 'ar' ? 'en' : 'ar')}><Languages className="size-4" />{lang === 'ar' ? 'English' : 'العربية'}</Button>
          <Button variant="soft" onClick={logout}><LogOut className="size-4" />{t('تسجيل الخروج', 'Sign out')}</Button>
          <Button variant="danger" onClick={destroy} busy={busy}>{t('حذف الحساب', 'Delete account')}</Button>
        </div>
      </Panel>
    </div>
  )
}

export function Manage() {
  const { group, isLeader, me, reload } = useApp()
  const gid = group!.group_id
  const t = useT()
  const fmt = useFormat()
  const { busy, run } = useAction()
  const { confirm } = useFeedback()
  const [link, setLink] = useState('')
  const allowed = isLeader || me!.isAdmin
  const q = useQuery(async () => ({
    members: (await must(supabase.from('group_members').select('user_id, role, profiles(display_name, avatar_path)').eq('group_id', gid).order('created_at'))) as unknown as
      { user_id: string; role: string; profiles: { display_name: string | null; avatar_path: string | null } }[],
    invites: await must(supabase.from('group_invitations').select('*').eq('group_id', gid).is('revoked_at', null).gt('expires_at', new Date().toISOString()).order('created_at', { ascending: false })),
    reports: await must(supabase.from('reports').select('*').eq('group_id', gid).eq('status', 'open').order('created_at', { ascending: false })),
    logs: await must(supabase.from('audit_logs').select('*').eq('group_id', gid).order('created_at', { ascending: false }).limit(20)),
  }), [gid])
  if (!allowed) return <Empty>{t('هذه الصفحة لليدر فقط.', 'Leaders only.')}</Empty>

  const invite = () => run(async () => {
    const token = await must(supabase.rpc('create_invitation', { p_group: gid, p_days: 7, p_max_uses: 100 }))
    setLink(`${location.origin}${import.meta.env.BASE_URL}join/${token}`)
    await q.reload()
  })
  return (
    <div className="space-y-4">
      <Title hint={group!.name}>{t('إدارة المجموعة', 'Manage group')}</Title>
      <Panel className="space-y-3">
        <h2 className="font-bold">{t('دعوة الأعضاء', 'Invitations')}</h2>
        <Button onClick={invite} busy={busy}>{t('إنشاء رابط دعوة (7 أيام)', 'Create invite link (7 days)')}</Button>
        {link && (
          <div className="flex gap-2">
            <input readOnly dir="ltr" className="input" value={link} aria-label={t('رابط الدعوة', 'Invite link')} onFocus={(e) => e.target.select()} />
            <Button variant="soft" aria-label={t('نسخ', 'Copy')} onClick={() => run(() => navigator.clipboard.writeText(link), t('تم النسخ', 'Copied'))}><Copy className="size-4" /></Button>
          </div>
        )}
        {q.data?.invites!.map((i) => (
          <div key={i.id} className="flex items-center justify-between gap-2 text-sm">
            <span>{t('ينتهي', 'Expires')} {fmt.date(i.expires_at)} · {i.uses}/{i.max_uses}</span>
            <Button variant="danger" onClick={() => run(async () => { await must(supabase.from('group_invitations').update({ revoked_at: new Date().toISOString() }).eq('id', i.id)); setLink(''); await q.reload() })}>{t('إلغاء', 'Revoke')}</Button>
          </div>
        ))}
      </Panel>
      <Load q={q}>{(d) => (
        <>
          <Panel>
            <h2 className="mb-2 font-bold">{t('الأعضاء', 'Members')} ({d.members.length})</h2>
            {d.members.map((m) => (
              <div key={m.user_id} className="flex flex-wrap items-center gap-2 border-b border-navy/6 py-2">
                <Avatar path={m.profiles.avatar_path} name={m.profiles.display_name} size={32} />
                <span className="flex-1 text-sm">{m.profiles.display_name}{m.role === 'leader' && <span className="ms-2 rounded-full bg-gold/20 px-2 text-xs">{t('ليدر', 'Leader')}</span>}</span>
                {me!.isAdmin && <Button variant="soft" onClick={() => run(async () => { await must(supabase.rpc('set_member_role', { p_group: gid, p_user: m.user_id, p_role: m.role === 'leader' ? 'member' : 'leader' })); await q.reload(); await reload() })}>{m.role === 'leader' ? t('إلغاء القيادة', 'Make member') : t('تعيين ليدر', 'Make leader')}</Button>}
                {m.user_id !== me!.userId && (me!.isAdmin || m.role === 'member') && <Button variant="danger" onClick={async () => {
                  if (await confirm({ title: t('إزالة العضو؟', 'Remove member?'), body: m.profiles.display_name, ok: t('إزالة', 'Remove'), danger: true }))
                    await run(async () => { await must(supabase.rpc('remove_member', { p_group: gid, p_user: m.user_id })); await q.reload() })
                }}>{t('إزالة', 'Remove')}</Button>}
              </div>
            ))}
          </Panel>
          <Panel>
            <h2 className="mb-2 font-bold">{t('البلاغات', 'Reports')}</h2>
            {d.reports!.length ? d.reports!.map((r) => (
              <div key={r.id} className="flex items-center gap-2 border-b border-navy/6 py-2 text-sm">
                <span className="flex-1"><Link className="font-semibold underline" to={r.target_type === 'message' ? '/chat' : '/library'}>{r.target_type === 'message' ? t('رسالة', 'Message') : t('ملف', 'File')}</Link>: {r.reason}</span>
                <Button variant="soft" onClick={() => run(async () => { await must(supabase.from('reports').update({ status: 'resolved' }).eq('id', r.id)); await q.reload() })}>{t('تمت المعالجة', 'Resolve')}</Button>
              </div>
            )) : <Empty>{t('لا توجد بلاغات', 'No reports')}</Empty>}
          </Panel>
          <Panel>
            <h2 className="mb-2 font-bold">{t('سجل الإجراءات', 'Audit log')}</h2>
            {d.logs!.map((l) => <p key={l.id} className="flex justify-between border-b border-navy/6 py-1.5 text-xs"><span dir="ltr">{l.action}</span><span className="text-muted">{d.members.find((m) => m.user_id === l.actor_id)?.profiles.display_name} · {fmt.date(l.created_at)}</span></p>)}
          </Panel>
        </>
      )}</Load>
      {me!.isAdmin && <Panel><h2 className="font-bold">{t('مجموعة جديدة (مدير المنصة)', 'New group (platform admin)')}</h2><CreateGroup /></Panel>}
    </div>
  )
}
