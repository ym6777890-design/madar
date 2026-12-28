import { useEffect, useState } from 'react'
import { useApp } from '../lib/app'
import { useT } from '../lib/i18n'
import { useFeedback } from '../components/ui'
import { backend } from './backend'
import { listRecordings, onLocalChange, type LocalRecording } from './db'
import { recoverInterrupted } from './recorder'
import { getPrefs } from './prefs'
import { refreshStatuses, syncAll, syncRecording } from './sync'

export function useLocalRecordings() {
  const { me } = useApp()
  const [list, setList] = useState<LocalRecording[] | null>(null)
  useEffect(() => {
    const load = () => void listRecordings(me!.userId).then(setList).catch(() => setList([]))
    load()
    return onLocalChange(load)
  }, [me!.userId])
  return list
}

export function useSync() {
  const t = useT()
  const { toast } = useFeedback()
  return {
    async sync(id: string) {
      if (!navigator.onLine) return toast(t('سيُرفع عند عودة الإنترنت', 'It will upload when you are back online'))
      if ((await syncRecording(backend, id)) === 'not_configured')
        toast(t('رُفع التسجيل، لكن خدمة التفريغ لم تُضبط بعد (مفتاح المزود غير موجود).', 'Uploaded, but the transcription service is not set up yet (no provider key).'), true)
    },
  }
}

/** Mounted once: recovers interrupted recordings and syncs on start, reconnect, focus and every 30s. */
export function useAutoSync() {
  const { me, online } = useApp()
  const userId = me?.userId
  useEffect(() => {
    if (!userId) return
    let running = false
    const pass = async () => {
      if (running) return
      running = true
      try {
        await recoverInterrupted(userId)
        if (!navigator.onLine) return
        if (getPrefs().autoSync) await syncAll(backend, userId)
        else await refreshStatuses(backend, userId)
      } catch (e) {
        console.warn('sync', e)
      } finally {
        running = false
      }
    }
    void pass()
    const id = setInterval(pass, 30_000)
    const visible = () => { if (document.visibilityState === 'visible') void pass() }
    document.addEventListener('visibilitychange', visible)
    return () => { clearInterval(id); document.removeEventListener('visibilitychange', visible) }
  }, [userId, online])
}
