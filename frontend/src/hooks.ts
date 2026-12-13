import { useCallback, useEffect, useRef, useState } from 'react'

/**
 * Loads data, optionally re-polling every `intervalMs`. Keeps the previous data while refreshing.
 * Responses from an older `deps` generation are dropped so a slow request can't overwrite newer data.
 */
export function usePoll<T>(load: () => Promise<T>, deps: unknown[], intervalMs = 0) {
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  /** When data last arrived (ms since epoch), for "updated at" notes. */
  const [updatedAt, setUpdatedAt] = useState<number | null>(null)
  const loadRef = useRef(load)
  const generation = useRef(0)

  useEffect(() => {
    loadRef.current = load
  })

  const refresh = useCallback(async () => {
    const gen = generation.current
    try {
      const d = await loadRef.current()
      if (gen !== generation.current) return
      setData(d)
      setUpdatedAt(Date.now())
      setError(null)
    } catch (e) {
      if (gen !== generation.current) return
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      if (gen === generation.current) setLoading(false)
    }
  }, [])

  // New deps: start a fresh generation and load immediately.
  useEffect(() => {
    generation.current++
    setLoading(true)
    setData(null)
    setError(null)
    refresh()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, refresh])

  // Polling is separate so toggling it doesn't clear what's on screen.
  useEffect(() => {
    if (intervalMs <= 0) return
    const id = setInterval(refresh, intervalMs)
    return () => clearInterval(id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, intervalMs, refresh])

  return { data, error, loading, refresh, updatedAt }
}

/** Mirrors a few pieces of UI state into the query string so views can be bookmarked/shared. */
export function readQuery(key: string): string {
  return new URLSearchParams(window.location.search).get(key) ?? ''
}

export function writeQuery(values: Record<string, string>) {
  const params = new URLSearchParams(window.location.search)
  for (const [k, v] of Object.entries(values)) {
    if (v) params.set(k, v)
    else params.delete(k)
  }
  const qs = params.toString()
  window.history.replaceState(null, '', qs ? `?${qs}` : window.location.pathname)
}

/** Is anything answering on localhost:port? A no-cors request from this browser fails when nothing listens. */
async function listening(port: number): Promise<boolean> {
  if (window.location.hostname === 'localhost' && window.location.port === String(port)) return true
  const ctl = new AbortController()
  const t = setTimeout(() => ctl.abort(), 1500)
  try {
    await fetch(`http://localhost:${port}/`, { mode: 'no-cors', cache: 'no-store', signal: ctl.signal })
    return true
  } catch {
    return false
  } finally {
    clearTimeout(t)
  }
}

/**
 * Which local ports answer on this machine, checked every 5 seconds. Red Skull runs in the cluster and cannot see
 * your port-forwards, so the browser looks.
 */
export function useListening(ports: number[]): Map<number, boolean> {
  const [up, setUp] = useState<Map<number, boolean>>(new Map())
  const key = [...new Set(ports)].sort((a, b) => a - b).join(',')
  useEffect(() => {
    if (!key) return
    let live = true
    const list = key.split(',').map(Number)
    const check = () =>
      list.forEach((p) =>
        listening(p).then((ok) => {
          if (live) setUp((m) => (m.get(p) === ok ? m : new Map(m).set(p, ok)))
        }),
      )
    check()
    const id = setInterval(check, 5000)
    return () => {
      live = false
      clearInterval(id)
    }
  }, [key])
  return up
}
