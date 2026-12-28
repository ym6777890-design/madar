import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'

export type Lang = 'ar' | 'en'
const Ctx = createContext<{ lang: Lang; setLang: (l: Lang) => void }>({ lang: 'ar', setLang: () => {} })

export function I18nProvider({ children }: { children: ReactNode }) {
  const [lang, setLang] = useState<Lang>(() => (localStorage.getItem('madar.lang') as Lang) || 'ar')
  useEffect(() => {
    localStorage.setItem('madar.lang', lang)
    document.documentElement.lang = lang
    document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr'
  }, [lang])
  return <Ctx.Provider value={{ lang, setLang }}>{children}</Ctx.Provider>
}

export const useLang = () => useContext(Ctx)

/** t('عربي', 'English') keeps both strings next to where they are used. */
export function useT() {
  const { lang } = useContext(Ctx)
  return (ar: string, en: string) => (lang === 'ar' ? ar : en)
}

const locale = (lang: Lang) => (lang === 'ar' ? 'ar-EG' : 'en-GB')

export function useFormat() {
  const { lang } = useContext(Ctx)
  return {
    date: (v: string) => new Date(v).toLocaleDateString(locale(lang), { day: 'numeric', month: 'short', year: 'numeric' }),
    time: (v: string) => new Date(v).toLocaleTimeString(locale(lang), { hour: '2-digit', minute: '2-digit' }),
    size: (b: number) => (b < 1048576 ? `${Math.max(1, Math.round(b / 1024))} KB` : `${(b / 1048576).toFixed(1)} MB`),
  }
}

export function clock(ms: number) {
  const s = Math.floor(ms / 1000)
  const two = (n: number) => String(n).padStart(2, '0')
  return `${two(Math.floor(s / 3600))}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}`
}
