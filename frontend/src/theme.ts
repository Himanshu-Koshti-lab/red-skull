import { useCallback, useEffect, useState } from 'react'

/** 'system' follows the OS setting (prefers-color-scheme) and updates when it changes. */
export type ThemePref = 'system' | 'light' | 'dark'
export type Theme = 'light' | 'dark'

const KEY = 'red-skull.theme'
const media = window.matchMedia('(prefers-color-scheme: light)')

export function readPref(): ThemePref {
  try {
    const v = localStorage.getItem(KEY)
    if (v === 'light' || v === 'dark' || v === 'system') return v
  } catch {
    // storage blocked: fall back to the OS setting
  }
  return 'system'
}

export function resolve(pref: ThemePref): Theme {
  if (pref === 'system') return media.matches ? 'light' : 'dark'
  return pref
}

/** Sets data-theme on <html>; index.css keys the light palette off it (dark is the default). */
export function applyTheme(pref: ThemePref) {
  document.documentElement.dataset.theme = resolve(pref)
}

const ORDER: ThemePref[] = ['system', 'light', 'dark']

/** Shared across components: every useTheme() stays in sync through this event. */
const CHANGED = 'red-skull:theme'

export function useTheme() {
  const [pref, setPrefState] = useState<ThemePref>(readPref)

  useEffect(() => {
    applyTheme(pref)
    if (pref !== 'system') return
    const onOs = () => applyTheme('system')
    media.addEventListener('change', onOs)
    return () => media.removeEventListener('change', onOs)
  }, [pref])

  useEffect(() => {
    const sync = () => setPrefState(readPref())
    window.addEventListener(CHANGED, sync)
    window.addEventListener('storage', sync) // other tabs
    return () => {
      window.removeEventListener(CHANGED, sync)
      window.removeEventListener('storage', sync)
    }
  }, [])

  const setPref = useCallback((p: ThemePref) => {
    try {
      localStorage.setItem(KEY, p)
    } catch {
      // not persisted, still applied for this page
    }
    setPrefState(p)
    window.dispatchEvent(new Event(CHANGED))
  }, [])

  const cycle = useCallback(() => setPref(ORDER[(ORDER.indexOf(pref) + 1) % ORDER.length]), [pref, setPref])

  return { pref, theme: resolve(pref), setPref, cycle }
}
