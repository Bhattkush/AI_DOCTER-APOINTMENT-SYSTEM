import { useSyncExternalStore } from 'react'

export type Theme = 'light' | 'dark' | 'system'
const key = 'mediconnect.theme'
const system = window.matchMedia('(prefers-color-scheme: dark)')
const listeners = new Set<() => void>()
let timeout: number | undefined

function storedPreference(): Theme {
  try {
    const value = localStorage.getItem(key)
    if (value === 'light' || value === 'dark') return value
  } catch { /* Private browsers can block storage. */ }
  return 'system'
}

let preference = storedPreference()
function paint(animate = false) {
  const root = document.documentElement
  const mode = preference === 'system' ? (system.matches ? 'dark' : 'light') : preference
  if (animate && root.dataset.theme !== mode) {
    root.classList.add('theme-changing')
    window.clearTimeout(timeout)
    timeout = window.setTimeout(() => root.classList.remove('theme-changing'), 200)
  }
  root.dataset.theme = mode
  root.style.colorScheme = mode
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', mode === 'dark' ? '#10151e' : '#f5f7fa')
}

system.addEventListener('change', () => { if (preference === 'system') paint(true) })
window.addEventListener('storage', event => {
  if (event.key !== key && event.key !== null) return
  preference = storedPreference()
  paint(true)
  listeners.forEach(listener => listener())
})
paint()

export function setTheme(value: Theme) {
  preference = value
  try { localStorage.setItem(key, value) } catch { /* Retain the in-memory setting. */ }
  paint(true)
  listeners.forEach(listener => listener())
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function useTheme() { return useSyncExternalStore(subscribe, () => preference) }
