/** 主题切换：light/dark，localStorage 持久化，默认跟随系统偏好。 */

import { useEffect, useState } from 'react'

export type Theme = 'light' | 'dark'

const KEY = 'pt.theme'

export function loadTheme(): Theme {
  const v = localStorage.getItem(KEY)
  if (v === 'light' || v === 'dark') return v
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
}

export function applyTheme(t: Theme): void {
  document.documentElement.dataset.theme = t
}

/** 切换主题并广播事件，图表等监听方据此重绘。 */
export function useTheme(): [Theme, () => void] {
  const [theme, setTheme] = useState<Theme>(loadTheme)

  useEffect(() => {
    applyTheme(theme)
  }, [theme])

  const toggle = () => {
    const next: Theme = theme === 'dark' ? 'light' : 'dark'
    localStorage.setItem(KEY, next)
    setTheme(next)
    window.dispatchEvent(new Event('pt-theme-changed'))
  }
  return [theme, toggle]
}

/** 供非组件（如 Plotly 封装）订阅当前主题。 */
export function useThemeValue(): Theme {
  const [theme, setTheme] = useState<Theme>(loadTheme)
  useEffect(() => {
    const onChange = () => setTheme(loadTheme())
    window.addEventListener('pt-theme-changed', onChange)
    return () => window.removeEventListener('pt-theme-changed', onChange)
  }, [])
  return theme
}
