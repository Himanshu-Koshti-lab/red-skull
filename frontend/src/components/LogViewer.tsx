import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { api } from '../api'

const MAX_LINES = 10000
const TAILS = [100, 500, 1000, 5000]

interface Line {
  id: number
  text: string
}

type Status = 'connecting' | 'live' | 'ended' | 'disconnected' | 'loaded' | 'error'

interface Props {
  namespace: string
  pod: string
  container: string
  running: boolean
  hasPrevious: boolean
}

export default function LogViewer({ namespace, pod, container, running, hasPrevious }: Props) {
  const [tail, setTail] = useState(500)
  const [follow, setFollow] = useState(running)
  const [previous, setPrevious] = useState(false)
  const [timestamps, setTimestamps] = useState(false)
  const [wrap, setWrap] = useState(false)
  const [filter, setFilter] = useState('')
  const [onlyMatches, setOnlyMatches] = useState(true)
  const [paused, setPaused] = useState(false)
  const [lines, setLines] = useState<Line[]>([])
  const [pending, setPending] = useState(0)
  const [status, setStatus] = useState<Status>('connecting')
  const [error, setError] = useState<string | null>(null)
  const [generation, setGeneration] = useState(0) // bump to reconnect / reload

  const nextId = useRef(0)
  const pausedRef = useRef(paused)
  const buffer = useRef<string[]>([])
  const scroller = useRef<HTMLDivElement>(null)
  const stick = useRef(true) // read by effects; `atBottom` mirrors it for rendering
  const [atBottom, setAtBottom] = useState(true)

  pausedRef.current = paused

  const append = useCallback((incoming: string[]) => {
    setLines((prev) => {
      const add = incoming.map((text) => ({ id: nextId.current++, text }))
      const merged = prev.length + add.length > MAX_LINES ? [...prev, ...add].slice(-MAX_LINES) : [...prev, ...add]
      return merged
    })
  }, [])

  const streaming = follow && !previous

  useEffect(() => {
    setLines([])
    setError(null)
    buffer.current = []
    setPending(0)
    stick.current = true
    setAtBottom(true)

    if (!streaming) {
      let cancelled = false
      setStatus('connecting')
      api
        .logs(namespace, pod, container, tail, previous, timestamps)
        .then((text) => {
          if (cancelled) return
          const arr = text ? text.replace(/\n$/, '').split('\n') : []
          append(arr)
          setStatus('loaded')
        })
        .catch((e: Error) => {
          if (cancelled) return
          setError(e.message)
          setStatus('error')
        })
      return () => {
        cancelled = true
      }
    }

    setStatus('connecting')
    const es = new EventSource(api.logStreamUrl(namespace, pod, container, tail, timestamps))
    es.onopen = () => setStatus('live')
    es.addEventListener('lines', (ev) => {
      setStatus('live')
      const batch: string[] = JSON.parse((ev as MessageEvent).data)
      if (pausedRef.current) {
        buffer.current.push(...batch)
        if (buffer.current.length > MAX_LINES) buffer.current = buffer.current.slice(-MAX_LINES)
        setPending(buffer.current.length)
      } else {
        append(batch)
      }
    })
    es.addEventListener('end', () => {
      setStatus('ended')
      es.close()
    })
    es.onerror = () => {
      // Don't let EventSource auto-reconnect: it would replay the tail and duplicate lines.
      es.close()
      setStatus((s) => (s === 'ended' ? s : 'disconnected'))
    }
    return () => es.close()
  }, [namespace, pod, container, tail, timestamps, previous, streaming, generation, append])

  // Resume: flush whatever arrived while paused.
  useEffect(() => {
    if (!paused && buffer.current.length) {
      append(buffer.current)
      buffer.current = []
      setPending(0)
    }
  }, [paused, append])

  const visible = useMemo(() => {
    const q = filter.toLowerCase()
    if (!q || !onlyMatches) return lines
    return lines.filter((l) => l.text.toLowerCase().includes(q))
  }, [lines, filter, onlyMatches])

  const matchCount = useMemo(() => {
    const q = filter.toLowerCase()
    if (!q) return 0
    return onlyMatches ? visible.length : lines.filter((l) => l.text.toLowerCase().includes(q)).length
  }, [lines, visible, filter, onlyMatches])

  useLayoutEffect(() => {
    const el = scroller.current
    if (el && stick.current) el.scrollTop = el.scrollHeight
  }, [visible])

  const onScroll = () => {
    const el = scroller.current
    if (!el) return
    stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40
    setAtBottom(stick.current)
  }

  const download = () => {
    const blob = new Blob([lines.map((l) => l.text).join('\n') + '\n'], { type: 'text/plain' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = `${pod}_${container}${previous ? '_previous' : ''}.log`
    a.click()
    URL.revokeObjectURL(a.href)
  }

  const jumpToBottom = () => {
    stick.current = true
    setAtBottom(true)
    const el = scroller.current
    if (el) el.scrollTop = el.scrollHeight
  }

  return (
    <div className="logs">
      <div className="log-toolbar">
        <input
          className="search small"
          placeholder="Search logs…"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
        {filter && <span className="muted small">{matchCount} matches</span>}
        <label className="toggle" title="Hide lines that don't match the search">
          <input type="checkbox" checked={onlyMatches} onChange={(e) => setOnlyMatches(e.target.checked)} />
          only matches
        </label>
        <span className="sep" />
        <label className="toggle">
          tail
          <select value={tail} onChange={(e) => setTail(Number(e.target.value))}>
            {TAILS.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        </label>
        <label className="toggle" title={running ? 'Stream new lines as they are written' : 'Container is not running'}>
          <input type="checkbox" checked={follow} disabled={previous} onChange={(e) => setFollow(e.target.checked)} />
          follow
        </label>
        <label className="toggle" title="Logs of the previous (crashed/restarted) container instance">
          <input
            type="checkbox"
            checked={previous}
            disabled={!hasPrevious}
            onChange={(e) => setPrevious(e.target.checked)}
          />
          previous
        </label>
        <label className="toggle">
          <input type="checkbox" checked={timestamps} onChange={(e) => setTimestamps(e.target.checked)} />
          timestamps
        </label>
        <label className="toggle">
          <input type="checkbox" checked={wrap} onChange={(e) => setWrap(e.target.checked)} />
          wrap
        </label>
        <span className="spacer" />
        {streaming && (
          <button onClick={() => setPaused((p) => !p)} className={paused ? 'active' : ''}>
            {paused ? `Resume${pending ? ` (+${pending})` : ''}` : 'Pause'}
          </button>
        )}
        <button onClick={() => setLines([])} title="Clear the view (doesn't touch the container)">
          Clear
        </button>
        <button onClick={download} disabled={!lines.length}>
          Download
        </button>
        {(!streaming || status === 'disconnected' || status === 'ended') && (
          <button onClick={() => setGeneration((g) => g + 1)}>{streaming ? 'Reconnect' : 'Reload'}</button>
        )}
      </div>

      <div className="log-status">
        <StatusBadge status={status} streaming={streaming} />
        <span className="muted small">
          {lines.length.toLocaleString()} lines{lines.length >= MAX_LINES ? ` (keeping last ${MAX_LINES.toLocaleString()})` : ''}
        </span>
      </div>

      {error && <div className="banner bad">{error}</div>}

      <div className={`log-view ${wrap ? 'wrap' : ''}`} ref={scroller} onScroll={onScroll}>
        {visible.length === 0 && status !== 'connecting' && !error && (
          <div className="empty">{filter && onlyMatches ? 'No lines match.' : 'No log output.'}</div>
        )}
        {visible.map((l) => (
          <LogLine key={l.id} text={l.text} query={filter} />
        ))}
      </div>
      {!atBottom && visible.length > 0 && (
        <button className="jump" onClick={jumpToBottom}>
          ↓ Jump to latest
        </button>
      )}
    </div>
  )
}

function StatusBadge({ status, streaming }: { status: Status; streaming: boolean }) {
  const map: Record<Status, [string, string]> = {
    connecting: ['warn', streaming ? 'connecting…' : 'loading…'],
    live: ['ok', 'streaming'],
    ended: ['idle', 'stream ended (container stopped)'],
    disconnected: ['bad', 'disconnected'],
    loaded: ['idle', 'snapshot'],
    error: ['bad', 'error'],
  }
  const [tone, label] = map[status]
  return (
    <span className={`badge ${tone}`}>
      {status === 'live' && <span className="live-dot" />}
      {label}
    </span>
  )
}

const LEVEL = /\b(FATAL|PANIC|ERROR|ERR|SEVERE|WARN(?:ING)?|INFO|DEBUG|TRACE)\b/i

function levelClass(text: string): string {
  const m = LEVEL.exec(text)
  if (!m) return ''
  const l = m[1].toUpperCase()
  if (l.startsWith('WARN')) return 'lvl-warn'
  if (l === 'INFO') return 'lvl-info'
  if (l === 'DEBUG' || l === 'TRACE') return 'lvl-debug'
  return 'lvl-error'
}

const LogLine = memo(function LogLine({ text, query }: { text: string; query: string }) {
  return <div className={`log-line ${levelClass(text)}`}>{query ? highlight(text, query) : text || ' '}</div>
})

function highlight(text: string, query: string) {
  const lower = text.toLowerCase()
  const q = query.toLowerCase()
  const parts: (string | React.ReactElement)[] = []
  let i = 0
  let k = 0
  for (;;) {
    const j = lower.indexOf(q, i)
    if (j < 0) break
    if (j > i) parts.push(text.slice(i, j))
    parts.push(<mark key={k++}>{text.slice(j, j + q.length)}</mark>)
    i = j + q.length
  }
  parts.push(text.slice(i))
  return parts
}
