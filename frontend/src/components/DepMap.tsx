import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'
import { age, podHealth, type Connection, type Health, type PodSummary, type PortForward, type ScaledDown } from '../api'
import { companions } from '../apps'
import { versionsOf } from '../format'
import { RestartPods, RestartWorkload, ScaleStepper, type Notify } from './Actions'
import { RESTARTABLE } from '../workloads'
import ForwardCell from './ForwardCell'
import HistorySection from './History'

/*
 * Map view: how the apps depend on each other, as a left-to-right flow. Every app is one node (companion workloads,
 * <app>-…-agent, fold into their app). Apps nobody calls sit on the left, the foundations everything leans on
 * (databases, brokers, identity) on the right; an app's column is how far it is from the bottom of its dependency
 * chain. Selecting an app shows its blast radius: what it needs (cyan) and what breaks if it goes down (rose).
 * An app is "at risk" when something it depends on, directly or not, is failing or degraded.
 */

interface Props {
  /** Every pod: health of apps on both ends of a connection. */
  allPods: PodSummary[]
  /** Every workload at 0 replicas: drawn as empty, dashed apps. */
  scaledDown: ScaledDown[]
  connections: Connection[] | null
  /** Selected namespaces; empty = all. Apps outside them show up faded when an app inside talks to them. */
  namespaces: string[]
  search: string
  /** Shown over the map, top left (the cluster strip). */
  stats?: ReactNode
  loading: boolean
  error: string | null
  onSelect: (p: PodSummary) => void
  /** Closes the pod panel: an app clicked while a pod is open takes the right side back. */
  onClosePod: () => void
  compact: boolean
  /** Port-forwards by "namespace/app", and whether each answers on this machine (same as the list's Port column). */
  forwards: Map<string, { f: PortForward; up: boolean }>
  notify: Notify
  /** Restart / scale for ADMINs while the server allows actions; null: read-only. */
  actions: { notify: Notify; onChanged: () => void } | null
}

interface MApp {
  key: string
  ns: string
  name: string
  pods: PodSummary[]
  /** Companion workloads folded in (pgaas-agent, …). */
  helpers: string[]
  health: Health
  scaled: boolean
  /** Outside the selected namespaces: shown because an app inside connects to it, or it to one. */
  outside: boolean
}

interface MEdge {
  from: string
  to: string
  /** Only a sidecar or companion workload holds the reference. */
  helper: boolean
  via: string[]
}

const SEVERITY: Record<Health, number> = { bad: 3, warn: 2, ok: 1, idle: 0 }
const HEALTH_LABEL: Record<Health, string> = { ok: 'Healthy', warn: 'Degraded', bad: 'Failing', idle: 'No pods' }
/** Namespace colours come from CSS (.nsc-0 … .nsc-7); this is how many there are. */
const NS_COLORS = 8
const keyOf = (ns: string, app: string) => `${ns}/${app}`
const badgeW = (n: number) => 12 + String(n).length * 8
const short = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s)

const NW = 232
const NH = 50
const COL_GAP = 92
const ROW_GAP = 18
const PAD = 36
/** The Standalone box: space above it, its title band, its inner padding. */
const BOX_GAP = 46
const BOX_HEAD = 40
const BOX_PAD = 16
const HEAD = 34

export default function DepMap({ allPods, scaledDown, connections, namespaces, search, stats, loading, error, onSelect, onClosePod, compact, forwards, notify, actions }: Props) {
  const [picked, setFocus] = useState<string | null>(null)
  const [hover, setHover] = useState<string | null>(null)
  const side = useSideWidth()

  const model = useMemo(() => buildModel(allPods, scaledDown, connections ?? [], namespaces), [allPods, scaledDown, connections, namespaces])
  // A search shows only the matching apps and the apps they talk to directly (either way), laid out on their own.
  const q = search.trim().toLowerCase()
  const shown = useMemo(() => searchView(model, q), [model, q])
  // A callback ref: the canvas mounts only after the data is in, and the observers must attach then.
  const [canvas, setCanvas] = useState<HTMLDivElement | null>(null)
  const size = useSize(canvas)
  // Rows spread out to fill the canvas' shape, so links have room and the map uses the height it is given.
  const aspect = size.w > 0 && size.h > 0 ? size.h / size.w : 0.5
  const layout = useMemo(() => layoutMap(shown.apps, shown.edges, aspect, shown.standalone), [shown, aspect])
  // The cluster strip sits over the top of the map: fitting keeps the map below it.
  const [statsEl, setStatsEl] = useState<HTMLDivElement | null>(null)
  const statsSize = useSize(statsEl)
  const zoom = usePanZoom(canvas, size, layout.width, layout.height, statsSize.h ? statsSize.h + 10 : 0)
  // A new search re-fits the map to what it shows.
  const refit = zoom.fit
  useEffect(() => refit(), [q]) // refit is a fresh function each render; only q matters
  const reach = useMemo(() => reachability(model.apps, model.edges), [model])

  // A focus whose app went away (namespace switched, app deleted) counts as none.
  const focus = picked && model.apps.has(picked) ? picked : null
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setFocus(null)
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const active = hover && model.apps.has(hover) ? hover : focus
  const needs = active ? reach.down.get(active)! : null
  const impacted = active ? reach.up.get(active)! : null


  if (error && !connections) return <div className="dep-map space"><div className="space-empty">Could not load connections: {error}</div></div>
  if (loading || !connections) return <div className="dep-map space"><div className="space-empty">Mapping dependencies…</div></div>

  const sel = focus ? model.apps.get(focus) : null
  const roleOf = (k: string) => (!active ? '' : k === active ? 'sel' : needs!.has(k) ? 'needs' : impacted!.has(k) ? 'impacted' : 'dim')
  const edgeRole = (e: MEdge) => {
    if (!active) return ''
    if ((e.from === active || needs!.has(e.from)) && needs!.has(e.to)) return 'needs'
    if ((e.to === active || impacted!.has(e.to)) && impacted!.has(e.from)) return 'impacted'
    return 'dim'
  }

  const { pos, cols } = layout
  const total = model.apps.size

  return (
    <div className={`dep-map space ${compact ? 'compact' : ''}`}>
      <div ref={setCanvas} className={`dm-canvas ${zoom.panning ? 'panning' : ''}`} onClick={() => !zoom.dragged() && setFocus(null)} {...zoom.handlers}>
        {model.apps.size === 0 ? (
          <div className="space-empty">No apps in the selected namespaces.</div>
        ) : shown.apps.size === 0 ? (
          <div className="space-empty">No app matches “{search.trim()}”.</div>
        ) : (
          <svg className="dm-svg" width={size.w} height={size.h}>
            <defs>
              {['base', 'needs', 'impacted'].map((m) => (
                <marker key={m} id={`dm-arrow-${m}`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
                  <path d="M0 1L10 5L0 9z" className={`dm-arrow ${m}`} />
                </marker>
              ))}
            </defs>
            <g transform={`translate(${zoom.x},${zoom.y}) scale(${zoom.k})`}>
            {cols.map((_, i) => (
              <text key={i} className="dm-col-label" x={PAD + i * (NW + COL_GAP) + NW / 2} y={PAD - 6} textAnchor="middle">
                {i === 0 ? 'ENTRY POINTS' : i === cols.length - 1 ? 'FOUNDATIONS' : `TIER ${i}`}
              </text>
            ))}
            {layout.box && (
              <g className="dm-standalone">
                <rect x={layout.box.x} y={layout.box.y} width={layout.box.w} height={layout.box.h} rx={14} />
                <text className="dm-standalone-title" x={layout.box.x + BOX_PAD} y={layout.box.y + 24}>
                  STANDALONE
                  <tspan className="dm-standalone-sub">{`  ·  ${shown.standalone.size} app${shown.standalone.size === 1 ? '' : 's'} with no connection to another app`}</tspan>
                </text>
              </g>
            )}
            <g className={active ? 'dm-focus' : ''}>
              {layout.paths.map(({ e, d }) => {
                const r = edgeRole(e)
                const marker = r === 'needs' || r === 'impacted' ? r : 'base'
                return (
                  <path key={`${e.from}>${e.to}`} d={d} className={`dm-edge ${e.helper ? 'helper' : ''} ${r}`} markerEnd={`url(#dm-arrow-${marker})`}>
                    <title>{`${model.apps.get(e.from)!.name} → ${model.apps.get(e.to)!.name}${e.helper ? ' (through a sidecar or agent)' : ''}\n${e.via.join('\n')}`}</title>
                  </path>
                )
              })}
              {[...shown.apps.values()].map((a) => {
                const p = pos.get(a.key)!
                const deps = reach.up.get(a.key)!.size
                const risk = reach.risk.get(a.key)
                const restarts = a.pods.reduce((n, x) => n + x.restarts, 0)
                const cls = [
                  'dm-node',
                  model.nsColor.get(a.ns),
                  a.health,
                  a.outside && 'outside',
                  a.scaled && 'scaled',
                  risk && 'risk',
                  focus === a.key && 'focused',
                  roleOf(a.key),
                  q && !shown.matched.has(a.key) && 'linked',
                ].filter(Boolean).join(' ')
                return (
                  <g
                    key={a.key}
                    className={cls}
                    transform={`translate(${p.x},${p.y})`}
                    onMouseEnter={() => setHover(a.key)}
                    onMouseLeave={() => setHover(null)}
                    onClick={(ev) => {
                      ev.stopPropagation()
                      if (zoom.dragged()) return
                      // With a pod open, the click shows this app's details in place of the pod.
                      if (compact) {
                        onClosePod()
                        setFocus(a.key)
                      } else setFocus(focus === a.key ? null : a.key)
                    }}
                    onDoubleClick={() => a.pods[0] && onSelect(a.pods[0])}
                  >
                    <title>{`${a.ns}/${a.name} — ${HEALTH_LABEL[a.health]}${risk ? `\nAt risk: depends on ${risk.map((k) => model.apps.get(k)!.name).join(', ')}` : ''}\n${deps} app${deps === 1 ? ' depends' : 's depend'} on it\nDouble-click: open its pod`}</title>
                    <rect className="dm-box" width={NW} height={NH} rx={11} />
                    <rect className="dm-ns-stripe" x={0} y={9} width={4} height={NH - 18} rx={2} fill="var(--nsc)" />
                    <circle className="dm-dot" cx={17} cy={18} r={4.5} />
                    <text className="dm-name" x={28} y={22}>{short(a.name, deps ? 19 : 23)}</text>
                    <text className="dm-sub" x={14} y={39}>
                      <tspan className="dm-ns-text">{short(a.ns, 14)}</tspan>
                      <tspan>{a.scaled ? ' · scaled to 0' : ` · ${a.pods.length} pod${a.pods.length === 1 ? '' : 's'}`}</tspan>
                      {restarts > 0 && <tspan className="dm-restarts">{` · ${restarts} restart${restarts === 1 ? '' : 's'}`}</tspan>}
                    </text>
                    {deps > 0 && (
                      <g className="dm-badge" transform={`translate(${NW - 10 - badgeW(deps)},8)`}>
                        <rect width={badgeW(deps)} height={18} rx={9} />
                        <text x={badgeW(deps) / 2} y={13} textAnchor="middle">{deps}</text>
                      </g>
                    )}
                    {deps > 0 && <rect className="dm-blast" x={8} y={NH - 3.5} width={Math.max(6, (NW - 16) * (deps / Math.max(1, total - 1)))} height={2.5} rx={1.25} />}
                    {risk && <circle className="dm-risk" cx={NW - 2} cy={2} r={6} />}
                  </g>
                )
              })}
            </g>
            </g>
          </svg>
        )}
        {stats && (
          <div ref={setStatsEl} className="dm-stats" onClick={(e) => e.stopPropagation()} onPointerDown={(e) => e.stopPropagation()}>{stats}</div>
        )}
        {model.apps.size > 0 && (
          <div className="space-controls dm-controls" onClick={(e) => e.stopPropagation()} onPointerDown={(e) => e.stopPropagation()}>
            <button onClick={() => zoom.zoomBy(1 / 1.25)} title="Zoom out (scroll down)">−</button>
            <span className="space-zoom">{Math.round(zoom.k * 100)}%</span>
            <button onClick={() => zoom.zoomBy(1.25)} title="Zoom in (scroll up)">+</button>
            <button onClick={zoom.fit} title="Fit the whole map (0)">⤢</button>
          </div>
        )}
      </div>

      {!compact && (
        <aside className="dm-side" style={{ width: side.width }} onClick={(e) => e.stopPropagation()}>
          <div
            className={`dm-side-resize ${side.dragging ? 'active' : ''}`}
            title="Drag to resize (double-click to reset)"
            onPointerDown={side.start}
            onPointerMove={side.move}
            onPointerUp={side.end}
            onPointerCancel={side.end}
            onDoubleClick={side.reset}
          />
          <div className="dm-side-scroll">
          {sel ? (
            <AppDetail key={sel.key} app={sel} model={model} reach={reach} onPick={setFocus} onSelect={onSelect} total={total} forwards={forwards} notify={notify} actions={actions} scaledDown={scaledDown} />
          ) : (
            <Hotspots model={model} reach={reach} onPick={setFocus} />
          )}
          </div>
        </aside>
      )}
    </div>
  )
}

/** The element's size, kept up to date. */
function useSize(el: HTMLElement | null) {
  const [size, setSize] = useState({ w: 0, h: 0 })
  useLayoutEffect(() => {
    if (!el) return
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }))
    ro.observe(el)
    return () => ro.disconnect()
  }, [el])
  return size
}

const ZOOM_MIN = 0.25
const ZOOM_MAX = 3

/**
 * Pan (drag the background) and zoom (wheel, around the pointer; + / − / fit buttons; keys + - 0). The map fits the
 * canvas until the user pans or zooms; Fit goes back to that.
 */
function usePanZoom(el: HTMLElement | null, size: { w: number; h: number }, cw: number, ch: number, top = 0) {
  const [view, setView] = useState<{ k: number; x: number; y: number } | null>(null)
  const drag = useRef<{ x: number; y: number; vx: number; vy: number; moved: boolean } | null>(null)
  const moved = useRef(false)
  const [panning, setPanning] = useState(false)

  const fitView = useMemo(() => {
    if (!size.w || !size.h) return { k: 1, x: 0, y: 0 }
    const h = size.h - top
    const k = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.min(size.w / cw, h / ch)))
    return { k, x: (size.w - cw * k) / 2, y: top + (h - ch * k) / 2 }
  }, [size.w, size.h, cw, ch, top])
  const v = view ?? fitView

  const zoomAt = useCallback(
    (factor: number, px: number, py: number) => {
      setView((cur) => {
        const c = cur ?? fitView
        const k = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, c.k * factor))
        return { k, x: px - ((px - c.x) * k) / c.k, y: py - ((py - c.y) * k) / c.k }
      })
    },
    [fitView],
  )

  // Wheel zoom needs a non-passive listener to stop the page from scrolling.
  useEffect(() => {
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      if ((e.target as Element).closest('.dm-controls, .dm-stats')) return
      e.preventDefault()
      const r = el.getBoundingClientRect()
      zoomAt(Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015)), e.clientX - r.left, e.clientY - r.top)
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [el, zoomAt])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as Element)?.closest?.('input, textarea')) return
      if (e.key === '+' || e.key === '=') zoomAt(1.25, size.w / 2, size.h / 2)
      else if (e.key === '-') zoomAt(1 / 1.25, size.w / 2, size.h / 2)
      else if (e.key === '0') setView(null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [zoomAt, size.w, size.h])

  const handlers = {
    onPointerDown: (e: ReactPointerEvent<HTMLDivElement>) => {
      // Panning may start anywhere, nodes included; the pointer is captured only once it really moves, so a
      // plain click still reaches the node.
      if (e.button !== 0 || (e.target as Element).closest('.dm-controls, .dm-stats')) return
      moved.current = false
      drag.current = { x: e.clientX, y: e.clientY, vx: v.x, vy: v.y, moved: false }
    },
    onPointerMove: (e: ReactPointerEvent<HTMLDivElement>) => {
      const d = drag.current
      if (!d) return
      const dx = e.clientX - d.x
      const dy = e.clientY - d.y
      if (!d.moved && Math.hypot(dx, dy) < 4) return
      if (!d.moved) {
        setPanning(true)
        e.currentTarget.setPointerCapture(e.pointerId)
      }
      d.moved = true
      moved.current = true
      setView({ k: v.k, x: d.vx + dx, y: d.vy + dy })
    },
    onPointerUp: () => {
      drag.current = null
      setPanning(false)
    },
    onPointerCancel: () => {
      drag.current = null
      setPanning(false)
    },
  }

  return {
    ...v,
    panning,
    handlers,
    /** True right after a pan: the click that ends it must not clear the selection. */
    dragged: () => {
      const m = moved.current
      moved.current = false
      return m
    },
    zoomBy: (f: number) => zoomAt(f, size.w / 2, size.h / 2),
    fit: () => setView(null),
  }
}

const SIDE_KEY = 'redskull.map.side'
const SIDE_W = 290
const SIDE_MIN = 240

/** The side panel's width: dragged by its left edge, kept in localStorage, double-click resets it. */
function useSideWidth() {
  const [width, setWidth] = useState(() => {
    const w = Number(localStorage.getItem(SIDE_KEY))
    return Number.isFinite(w) && w >= SIDE_MIN ? w : SIDE_W
  })
  const drag = useRef<{ x: number; w: number; max: number } | null>(null)
  const [dragging, setDragging] = useState(false)
  useEffect(() => {
    localStorage.setItem(SIDE_KEY, String(width))
  }, [width])
  const start = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.preventDefault()
    e.stopPropagation()
    const aside = e.currentTarget.parentElement!
    const max = Math.max(SIDE_MIN, (aside.parentElement?.clientWidth ?? 1200) * 0.7)
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = { x: e.clientX, w: aside.offsetWidth, max }
    setDragging(true)
  }
  const move = (e: ReactPointerEvent) => {
    const d = drag.current
    if (d) setWidth(Math.round(Math.min(d.max, Math.max(SIDE_MIN, d.w - (e.clientX - d.x)))))
  }
  const end = () => {
    drag.current = null
    setDragging(false)
  }
  return { width, dragging, start, move, end, reset: () => setWidth(SIDE_W) }
}

type Model = ReturnType<typeof buildModel>

function appMatches(a: MApp, q: string) {
  return [a.name, a.ns, ...a.helpers, a.health, ...a.pods.map((p) => p.status)].some((s) => s.toLowerCase().includes(q))
}

/** No search: the whole model. A search: the matching apps, the apps they connect to directly, and those links. */
function searchView(model: Model, q: string) {
  if (!q) return { apps: model.apps, edges: model.edges, standalone: model.standalone, matched: new Set<string>() }
  const matched = new Set([...model.apps.values()].filter((a) => appMatches(a, q)).map((a) => a.key))
  const keep = new Set(matched)
  for (const e of model.edges) {
    if (matched.has(e.from)) keep.add(e.to)
    if (matched.has(e.to)) keep.add(e.from)
  }
  return {
    apps: new Map([...model.apps].filter(([k]) => keep.has(k))),
    edges: model.edges.filter((e) => keep.has(e.from) && keep.has(e.to)),
    standalone: new Set([...model.standalone].filter((k) => keep.has(k))),
    matched,
  }
}
type Reach = ReturnType<typeof reachability>

function Hotspots({ model, reach, onPick }: { model: Model; reach: Reach; onPick: (k: string) => void }) {
  const ranked = [...model.apps.values()]
    .map((a) => ({ a, n: reach.up.get(a.key)!.size }))
    .filter((x) => x.n > 0)
    .sort((x, y) => y.n - x.n || x.a.name.localeCompare(y.a.name))
    .slice(0, 6)
  const max = ranked[0]?.n ?? 1
  const atRisk = [...model.apps.values()].filter((a) => reach.risk.has(a.key))
  const failing = [...model.apps.values()].filter((a) => a.health === 'bad' || a.health === 'warn')
  return (
    <>
      <div className="dm-section">
        <h4>Blast radius</h4>
        <p className="muted dm-note">Apps that would lose a dependency, directly or down the chain, if this one went down.</p>
        {ranked.length === 0 && <p className="muted">No dependencies found.</p>}
        {ranked.map(({ a, n }) => (
          <button key={a.key} className="dm-rank" onClick={() => onPick(a.key)}>
            <span className={`dot small ${a.health}`} />
            <span className="dm-rank-name">{a.name}</span>
            <span className="dm-rank-bar"><i style={{ width: `${(n / max) * 100}%` }} /></span>
            <b>{n}</b>
          </button>
        ))}
      </div>
      <div className="dm-section">
        <h4>Health ripple</h4>
        {failing.length === 0 ? (
          <p className="ok-text dm-note">Every app with a dependency is healthy: nothing at risk.</p>
        ) : (
          <>
            <p className="muted dm-note">
              {failing.length} unhealthy app{failing.length === 1 ? '' : 's'} put {atRisk.length} other{atRisk.length === 1 ? '' : 's'} at risk.
            </p>
            {failing.map((a) => (
              <button key={a.key} className="dm-rank" onClick={() => onPick(a.key)}>
                <span className={`dot small ${a.health}`} />
                <span className="dm-rank-name">{a.name}</span>
                <span className="muted">{HEALTH_LABEL[a.health]}</span>
                <b>{reach.up.get(a.key)!.size}</b>
              </button>
            ))}
          </>
        )}
      </div>
    </>
  )
}

function AppDetail({ app, model, reach, onPick, onSelect, total, forwards, notify, actions, scaledDown }: {
  app: MApp
  model: Model
  reach: Reach
  onPick: (k: string | null) => void
  onSelect: (p: PodSummary) => void
  total: number
  forwards: Map<string, { f: PortForward; up: boolean }>
  notify: Notify
  actions: { notify: Notify; onChanged: () => void } | null
  scaledDown: ScaledDown[]
}) {
  const direct = (dir: 'out' | 'in') =>
    model.edges.filter((e) => (dir === 'out' ? e.from === app.key : e.to === app.key)).map((e) => ({ e, other: model.apps.get(dir === 'out' ? e.to : e.from)! }))
  const needs = reach.down.get(app.key)!
  const impacted = reach.up.get(app.key)!
  const risk = reach.risk.get(app.key)
  const list = (keys: Set<string>) => [...keys].map((k) => model.apps.get(k)!).sort((a, b) => a.name.localeCompare(b.name))
  const restarts = app.pods.reduce((n, p) => n + p.restarts, 0)
  // Restart and scale (ADMINs): the selection lives here so the Restarts tile can act on it.
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [restarting, setRestarting] = useState<PodSummary[] | 'all' | null>(null)
  // Only pods a controller recreates can be restarted (a bare pod would be gone for good).
  const candidates = actions ? app.pods.filter((p) => p.workloadKind !== 'Pod' && p.workloadKind !== 'Static') : []
  const chosen = candidates.filter((p) => picked.has(p.name))
  const scaled = scaledDown.find((w) => w.namespace === app.ns && w.app === app.name)
  const main = app.pods.find((p) => p.app === app.name) ?? app.pods[0]
  const target = main
    ? { namespace: main.namespace, workloadKind: main.workloadKind, workloadName: main.workloadName }
    : scaled
      ? { namespace: scaled.namespace, workloadKind: scaled.kind, workloadName: scaled.name }
      : null
  const rollout = !!target && RESTARTABLE.includes(target.workloadKind) && app.pods.length > 0
  const afterRestart = () => {
    setPicked(new Set())
    actions?.onChanged()
  }
  return (
    <>
      <div className="dm-section">
        <div className="dm-head">
          <span className={`dot ${app.health}`} />
          <div>
            <div className="dm-title">{app.name}</div>
            <div className="muted">
              <span className={model.nsColor.get(app.ns)} style={{ color: 'var(--nsc)' }}>{app.ns}</span> · {HEALTH_LABEL[app.health]}
            </div>
          </div>
          <button className="icon" onClick={() => onPick(null)} title="Clear (Esc)">✕</button>
        </div>
        <div className="dm-facts">
          <div>
            <div className="dm-tilenum">
              {actions && target ? (
                <ScaleStepper target={target} refresh={app.pods.length} notify={actions.notify} onDone={actions.onChanged} bare>
                  <b>{app.pods.length}</b>
                </ScaleStepper>
              ) : (
                <b>{app.pods.length}</b>
              )}
            </div>
            <span>pods</span>
          </div>
          <div>
            <div className="dm-tilenum">
              <b>{restarts}</b>
              {actions && candidates.length > 0 && (
                <button
                  type="button"
                  className="dm-tilebtn"
                  disabled={!chosen.length && !rollout}
                  onClick={() => setRestarting(chosen.length ? chosen : 'all')}
                  title={chosen.length ? `Restart the ${chosen.length} selected pod${chosen.length === 1 ? '' : 's'}` : rollout ? 'Restart all pods, one by one (rollout restart)' : 'Select the pods to restart below'}
                  aria-label="Restart"
                >
                  ↻{chosen.length ? ` ${chosen.length}` : ''}
                </button>
              )}
            </div>
            <span>restarts</span>
          </div>
          <div><b>{needs.size}</b><span>needs</span></div>
          <div className="impact"><b>{impacted.size}</b><span>relying</span></div>
        </div>
        {impacted.size > 0 && (
          <p className="dm-note">
            If <b>{app.name}</b> goes down, <b className="bad-text">{impacted.size}</b> of {total - 1} other apps lose something they need.
          </p>
        )}
        {risk && (
          <p className="dm-note warn-text">At risk: depends on {risk.map((k) => model.apps.get(k)!.name).join(', ')}, which {risk.length === 1 ? 'is' : 'are'} not healthy.</p>
        )}
        {app.helpers.length > 0 && <p className="muted dm-note">Includes {app.helpers.map((h) => `${app.name}-${h}`).join(', ')}.</p>}
      </div>
      <PodsSection
        app={app}
        forwards={forwards}
        notify={notify}
        candidates={candidates}
        picked={picked}
        setPicked={setPicked}
        onSelect={onSelect}
      />
      {target?.workloadKind === 'Deployment' && (
        <HistorySection target={target} refresh={app.pods.map((p) => `${p.name}:${p.readyContainers}`).join(',')} actions={actions} />
      )}
      {restarting && actions && (restarting === 'all' ? (
        target && <RestartWorkload target={target} pods={app.pods.length} notify={actions.notify} onDone={afterRestart} onClose={() => setRestarting(null)} />
      ) : (
        <RestartPods pods={restarting} total={app.pods.length} notify={actions.notify} onDone={afterRestart} onClose={() => setRestarting(null)} />
      ))}
      <Links title="Calls directly" items={direct('out')} onPick={onPick} />
      <Links title="Called by" items={direct('in')} onPick={onPick} />
      {needs.size > direct('out').length && <Group title="Needs, down the chain" apps={list(needs)} tone="needs" onPick={onPick} />}
      {impacted.size > direct('in').length && <Group title="Breaks if it fails" apps={list(impacted)} tone="impacted" onPick={onPick} />}
    </>
  )
}

/** The app's pods with what the list shows for each; for ADMINs a checkbox to pick pods for the Restarts tile. */
function PodsSection({ app, forwards, notify, candidates, picked, setPicked, onSelect }: {
  app: MApp
  forwards: Map<string, { f: PortForward; up: boolean }>
  notify: Notify
  /** Pods the user may restart (empty: read-only). */
  candidates: PodSummary[]
  picked: Set<string>
  setPicked: (s: Set<string>) => void
  onSelect: (p: PodSummary) => void
}) {
  const chosen = candidates.filter((p) => picked.has(p.name))
  const all = candidates.length > 0 && chosen.length === candidates.length
  const mixed = versionsOf(app.pods).length > 1
  const can = (p: PodSummary) => candidates.includes(p)
  const toggle = (name: string) => {
    const n = new Set(picked)
    if (n.has(name)) n.delete(name)
    else n.add(name)
    setPicked(n)
  }
  if (app.pods.length === 0) return null
  return (
    <div className="dm-section">
      <div className="dm-pods-head">
        <h4>Pods <span className="muted">{app.pods.length}</span></h4>
        {candidates.length > 1 && (
          <label className="dm-selall">
            <input
              type="checkbox"
              checked={all}
              ref={(el) => {
                if (el) el.indeterminate = chosen.length > 0 && !all
              }}
              onChange={() => setPicked(all ? new Set() : new Set(candidates.map((p) => p.name)))}
            />
            {chosen.length ? `${chosen.length} selected` : 'Select all'}
          </label>
        )}
      </div>
      {app.pods.map((p) => (
        <MapPod
          key={`${p.namespace}/${p.name}`}
          p={p}
          mixed={mixed}
          forward={forwards.get(`${p.namespace}/${p.app}`)}
          notify={notify}
          onSelect={onSelect}
          checked={picked.has(p.name)}
          onToggle={can(p) && candidates.length > 1 ? () => toggle(p.name) : undefined}
        />
      ))}
    </div>
  )
}

/** One pod in the side panel: the same facts as its row in the list (version, ready, status, restarts, containers, node, IP, port, age). */
function MapPod({ p, mixed, forward, notify, onSelect, checked = false, onToggle }: {
  p: PodSummary
  mixed: boolean
  forward: { f: PortForward; up: boolean } | undefined
  notify: Notify
  onSelect: (p: PodSummary) => void
  checked?: boolean
  /** Shown (a checkbox) only when the user may restart this pod. */
  onToggle?: () => void
}) {
  const h = podHealth(p)
  return (
    <div className={`dm-podcard ${checked ? 'checked' : ''}`}>
      <div className="dm-podhead">
        {onToggle && <input type="checkbox" checked={checked} onChange={onToggle} aria-label={`Select ${p.name}`} title="Select for Restart" />}
        <button className="dm-link dm-pod" onClick={() => onSelect(p)} title={`Open ${p.name}: details, logs, env, events`}>
          <span className={`dot small ${h}`} />
          <span className="dm-rank-name">{p.name}</span>
          <span className={`dm-podstatus ${h}`}>{p.status}</span>
        </button>
      </div>
      <dl className="dm-podfacts">
        <div>
          <dt>Version</dt>
          <dd className={mixed ? 'warn-text' : ''} title={mixed ? 'Pods of this app run different versions' : (p.version ?? undefined)}>{p.version ?? '—'}</dd>
        </div>
        <div>
          <dt>Ready</dt>
          <dd>{p.readyContainers}/{p.totalContainers}</dd>
        </div>
        <div>
          <dt>Restarts</dt>
          <dd className={p.restarts ? 'warn-text' : ''}>{p.restarts}</dd>
        </div>
        <div>
          <dt>Age</dt>
          <dd>{age(p.createdAt)}</dd>
        </div>
        <div>
          <dt>Node</dt>
          <dd title={p.node ?? undefined}>{p.node ?? '—'}</dd>
        </div>
        <div>
          <dt>IP</dt>
          <dd title={p.podIp ?? undefined}>{p.podIp ?? '—'}</dd>
        </div>
        {forward && (
          <div>
            <dt>Port</dt>
            <dd><ForwardCell {...forward} notify={notify} /></dd>
          </div>
        )}
        {/* Containers fill the rest of the second row (two cells without a port-forward). */}
        <div className={forward ? '' : 'wide'}>
          <dt>Containers</dt>
          <dd className="dm-containers">
            {p.containers.map((c) => (
              <span
                key={c.name}
                className={c.init ? 'init' : ''}
                title={`${c.init ? 'init: ' : c.sidecar ? 'sidecar: ' : ''}${c.name}\n${c.image}\n${c.state}${c.reason ? ` (${c.reason})` : ''}\nrestarts: ${c.restarts}`}
              >
                <span className={`dot small ${c.ready ? 'ok' : c.state === 'terminated' && c.init ? 'idle' : 'warn'}`} />
                {c.name}
              </span>
            ))}
          </dd>
        </div>
      </dl>
    </div>
  )
}

/** Apps this one calls or is called by: compact cards side by side, name over how it connects. */
function Links({ title, items, onPick }: { title: string; items: { e: MEdge; other: MApp }[]; onPick: (k: string) => void }) {
  if (!items.length) return null
  return (
    <div className="dm-section">
      <h4>{title} <span className="muted">{items.length}</span></h4>
      <div className="dm-linkgrid">
      {items.map(({ e, other }) => (
        <button key={other.key} className="dm-link" onClick={() => onPick(other.key)} title={e.via.join('\n')}>
          <span className={`dot small ${other.health}`} />
          <span className="dm-rank-name">{other.name}</span>
          <span className="muted dm-via">{e.helper ? 'via agent' : short(e.via[0] ?? '', 22)}</span>
        </button>
      ))}
      </div>
    </div>
  )
}

function Group({ title, apps, tone, onPick }: { title: string; apps: MApp[]; tone: string; onPick: (k: string) => void }) {
  return (
    <div className="dm-section">
      <h4>{title} <span className="muted">{apps.length}</span></h4>
      <div className="dm-chips">
        {apps.map((a) => (
          <button key={a.key} className={`dm-chip ${tone}`} onClick={() => onPick(a.key)}>
            <span className={`dot small ${a.health}`} /> {a.name}
          </button>
        ))}
      </div>
    </div>
  )
}

/* ---------------------------------------------------------------- model */

function buildModel(allPods: PodSummary[], scaledDown: ScaledDown[], connections: Connection[], namespaces: string[]) {
  const scope = new Set(namespaces)
  const inScope = (ns: string) => scope.size === 0 || scope.has(ns)
  const fold = companions([...allPods.map((p) => (p.app ? keyOf(p.namespace, p.app) : '')), ...scaledDown.map((w) => keyOf(w.namespace, w.app))])
  const base = (k: string) => fold.get(k)?.base ?? k

  const every = new Map<string, MApp>()
  const touch = (k: string) => {
    let a = every.get(k)
    if (!a) {
      const ns = k.slice(0, k.indexOf('/'))
      a = { key: k, ns, name: k.slice(ns.length + 1), pods: [], helpers: [], health: 'idle', scaled: false, outside: !inScope(ns) }
      every.set(k, a)
    }
    return a
  }
  for (const p of allPods) {
    if (!p.app) continue
    const raw = keyOf(p.namespace, p.app)
    const a = touch(base(raw))
    a.pods.push(p)
    const c = fold.get(raw)
    if (c && !a.helpers.includes(c.name)) a.helpers.push(c.name)
  }
  for (const w of scaledDown) {
    const a = touch(base(keyOf(w.namespace, w.app)))
    if (!a.pods.length) a.scaled = true
  }
  for (const a of every.values()) {
    // Main pods first, so "open pod" opens the app and not its agent.
    a.pods.sort((x, y) => Number(fold.has(keyOf(x.namespace, x.app))) - Number(fold.has(keyOf(y.namespace, y.app))) || x.name.localeCompare(y.name))
    a.health = a.pods.map(podHealth).reduce<Health>((h, x) => (SEVERITY[x] > SEVERITY[h] ? x : h), 'idle')
    if (a.scaled) a.health = 'idle'
  }

  const merged = new Map<string, MEdge>()
  for (const c of connections) {
    const rawFrom = keyOf(c.fromNamespace, c.fromApp)
    const from = base(rawFrom)
    const to = base(keyOf(c.toNamespace, c.toApp))
    if (from === to) continue
    const helper = fold.has(rawFrom) || !c.direct
    const k = `${from}>${to}`
    const e = merged.get(k)
    if (e) {
      e.helper &&= helper
      e.via.push(...c.via.filter((v) => !e.via.includes(v)))
    } else merged.set(k, { from, to, helper, via: [...c.via] })
  }
  // Keep the links that touch the selected namespaces; their far ends come along as "outside" apps.
  const edges = [...merged.values()].filter((e) => inScope(every.get(e.from)?.ns ?? '') || inScope(every.get(e.to)?.ns ?? ''))
  const apps = new Map<string, MApp>()
  for (const e of edges) for (const k of [e.from, e.to]) apps.set(k, every.get(k) ?? touch(k))
  // Apps in the selected namespaces that talk to no other app (and no app talks to): the Standalone box.
  const standalone = new Set<string>()
  for (const a of [...every.values()].sort((x, y) => x.ns.localeCompare(y.ns) || x.name.localeCompare(y.name))) {
    if (apps.has(a.key) || a.outside) continue
    apps.set(a.key, a)
    standalone.add(a.key)
  }

  const nsColor = new Map<string, string>()
  ;[...new Set([...every.values()].map((a) => a.ns))].sort().forEach((ns, i) => nsColor.set(ns, `nsc-${i % NS_COLORS}`))
  return { apps, edges, nsColor, standalone }
}

/** Per app: what it needs (down), what relies on it (up), both transitive; and the unhealthy apps it leans on. */
function reachability(apps: Map<string, MApp>, edges: MEdge[]) {
  const out = new Map<string, string[]>()
  const inc = new Map<string, string[]>()
  for (const k of apps.keys()) {
    out.set(k, [])
    inc.set(k, [])
  }
  for (const e of edges) {
    out.get(e.from)!.push(e.to)
    inc.get(e.to)!.push(e.from)
  }
  const closure = (start: string, adj: Map<string, string[]>) => {
    const seen = new Set<string>()
    const stack = [...adj.get(start)!]
    while (stack.length) {
      const k = stack.pop()!
      if (k === start || seen.has(k)) continue
      seen.add(k)
      stack.push(...adj.get(k)!)
    }
    return seen
  }
  const down = new Map<string, Set<string>>()
  const up = new Map<string, Set<string>>()
  const risk = new Map<string, string[]>()
  for (const k of apps.keys()) {
    down.set(k, closure(k, out))
    up.set(k, closure(k, inc))
  }
  for (const [k, needs] of down) {
    const sick = [...needs].filter((n) => apps.get(n)!.health === 'bad' || apps.get(n)!.health === 'warn' || apps.get(n)!.scaled)
    if (sick.length) risk.set(k, sick)
  }
  return { down, up, risk }
}

/* ---------------------------------------------------------------- layout */

/**
 * Columns: cycles (A ↔ B) are collapsed first (Tarjan), then each group's column is the longest chain from it to
 * a foundation, flipped, so foundations line up on the right. Rows: grouped by namespace, then a few barycenter
 * sweeps to cut crossings.
 */
function layoutMap(apps: Map<string, MApp>, edges: MEdge[], aspect: number, standalone: Set<string>) {
  const keys = [...apps.keys()].filter((k) => !standalone.has(k)).sort()
  const out = new Map<string, string[]>(keys.map((k) => [k, []]))
  const inc = new Map<string, string[]>(keys.map((k) => [k, []]))
  for (const e of edges) {
    out.get(e.from)!.push(e.to)
    inc.get(e.to)!.push(e.from)
  }

  // Tarjan's strongly connected components.
  const comp = new Map<string, number>()
  const index = new Map<string, number>()
  const low = new Map<string, number>()
  const stack: string[] = []
  const on = new Set<string>()
  let i = 0
  let c = 0
  const visit = (v: string) => {
    index.set(v, i)
    low.set(v, i++)
    stack.push(v)
    on.add(v)
    for (const w of out.get(v)!) {
      if (!index.has(w)) {
        visit(w)
        low.set(v, Math.min(low.get(v)!, low.get(w)!))
      } else if (on.has(w)) low.set(v, Math.min(low.get(v)!, index.get(w)!))
    }
    if (low.get(v) === index.get(v)) {
      let w: string
      do {
        w = stack.pop()!
        on.delete(w)
        comp.set(w, c)
      } while (w !== v)
      c++
    }
  }
  for (const k of keys) if (!index.has(k)) visit(k)

  // Height of each component: longest path to a component with no way out.
  const height = new Map<number, number>()
  const h = (cc: number): number => {
    if (height.has(cc)) return height.get(cc)!
    height.set(cc, 0)
    let best = 0
    for (const k of keys) {
      if (comp.get(k) !== cc) continue
      for (const w of out.get(k)!) if (comp.get(w) !== cc) best = Math.max(best, h(comp.get(w)!) + 1)
    }
    height.set(cc, best)
    return best
  }
  const maxH = Math.max(0, ...keys.map((k) => h(comp.get(k)!)))
  // Apps only called (never calling) go to the far right; callers nobody calls start at column 0.
  const colOf = new Map(keys.map((k) => [k, maxH - h(comp.get(k)!)]))
  for (const k of keys) {
    // An entry point with a short chain moves left to column 0 rather than floating mid-map.
    if (inc.get(k)!.length === 0) colOf.set(k, 0)
  }

  const cols: string[][] = Array.from({ length: maxH + 1 }, () => [])
  for (const k of keys) cols[colOf.get(k)!].push(k)
  for (const col of cols) col.sort((a, b) => apps.get(a)!.ns.localeCompare(apps.get(b)!.ns) || a.localeCompare(b))

  const rank = new Map<string, number>()
  const setRanks = () => cols.forEach((col) => col.forEach((k, r) => rank.set(k, r)))
  setRanks()
  const bary = (k: string, nb: string[]) => (nb.length ? nb.reduce((s, x) => s + rank.get(x)!, 0) / nb.length : rank.get(k)!)
  for (let pass = 0; pass < 6; pass++) {
    const order = pass % 2 === 0 ? cols : [...cols].reverse()
    for (const col of order) {
      const score = new Map(col.map((k) => [k, bary(k, pass % 2 === 0 ? inc.get(k)! : out.get(k)!)]))
      col.sort((a, b) => score.get(a)! - score.get(b)! || apps.get(a)!.ns.localeCompare(apps.get(b)!.ns))
      col.forEach((k, r) => rank.set(k, r))
    }
  }

  const tallest = Math.max(1, ...cols.map((col) => col.length))
  const flowCols = keys.length ? cols.length : 0
  // The Standalone box is as wide as the flow (at least 3 apps across), so the map keeps its shape.
  const boxCols = Math.max(Math.min(standalone.size, 3), flowCols)
  const width = PAD * 2 + Math.max(flowCols, boxCols, 1) * NW + (Math.max(flowCols, boxCols, 1) - 1) * COL_GAP + 40
  // As much room between rows as the canvas' shape allows (at least ROW_GAP, at most a node and a half).
  const want = width * aspect - PAD * 2 - HEAD - tallest * NH
  const gap = tallest > 1 ? Math.min(NH * 1.5, Math.max(ROW_GAP, want / (tallest - 1))) : ROW_GAP
  const span = tallest * (NH + gap) - gap
  const pos = new Map<string, { x: number; y: number }>()
  cols.forEach((col, ci) => {
    // A shorter column spreads over the same height, so its links run flatter.
    const g = col.length > 1 ? Math.min((span - col.length * NH) / (col.length - 1), gap * 1.6) : gap
    const colSpan = col.length * (NH + g) - g
    const top = PAD + HEAD - 10 + (span - colSpan) / 2
    col.forEach((k, r) => pos.set(k, { x: PAD + ci * (NW + COL_GAP), y: top + r * (NH + g) }))
  })

  // Spread the ends of a node's links along its side so they don't all meet in one point.
  const portY = (k: string, side: 'out' | 'in', other: string) => {
    const list = (side === 'out' ? out : inc).get(k)!.filter((x) => colOf.get(x) !== colOf.get(k))
    list.sort((a, b) => pos.get(a)!.y - pos.get(b)!.y)
    const n = list.length
    const idx = list.indexOf(other)
    const step = Math.min(7, (NH - 16) / Math.max(1, n - 1))
    return pos.get(k)!.y + NH / 2 + (idx - (n - 1) / 2) * step
  }

  const paths = edges.map((e) => {
    const a = pos.get(e.from)!
    const b = pos.get(e.to)!
    let d: string
    if (colOf.get(e.from)! < colOf.get(e.to)!) {
      const x1 = a.x + NW
      const y1 = portY(e.from, 'out', e.to)
      const x2 = b.x - 2
      const y2 = portY(e.to, 'in', e.from)
      const dx = Math.max(40, (x2 - x1) * 0.5)
      d = `M${x1},${y1} C${x1 + dx},${y1} ${x2 - dx},${y2} ${x2},${y2}`
    } else if (colOf.get(e.from) === colOf.get(e.to)) {
      // Same column (a cycle, or an entry point calling another): a bow on the right going down, on the left going up.
      const down = b.y > a.y
      const x = down ? a.x + NW : a.x
      const bow = (down ? 1 : -1) * (30 + Math.abs(b.y - a.y) * 0.12)
      const y1 = a.y + NH / 2 + (down ? 6 : -6)
      const y2 = b.y + NH / 2 + (down ? -6 : 6)
      const x2 = down ? x + 2 : x - 2
      d = `M${x},${y1} C${x + bow},${y1} ${x + bow},${y2} ${x2},${y2}`
    } else {
      // Backwards (only inside a cycle collapsed across columns): loop over the top.
      const x1 = a.x + NW / 2
      const x2 = b.x + NW / 2
      const top = Math.min(a.y, b.y) - 26
      d = `M${x1},${a.y} C${x1},${top} ${x2},${top} ${x2},${b.y - 2}`
    }
    return { e, d }
  })

  // Standalone apps: a grid inside one box, below the flow (or at the top when nothing is connected).
  let box: { x: number; y: number; w: number; h: number } | null = null
  let bottom = keys.length ? PAD + HEAD + span : PAD
  if (standalone.size) {
    const per = Math.max(1, boxCols)
    const rows = Math.ceil(standalone.size / per)
    const y = keys.length ? bottom + BOX_GAP : PAD
    const w = per * NW + (per - 1) * COL_GAP + BOX_PAD * 2
    box = { x: PAD - BOX_PAD, y, w, h: BOX_HEAD + rows * (NH + ROW_GAP) - ROW_GAP + BOX_PAD }
    ;[...standalone].forEach((k, n) =>
      pos.set(k, { x: PAD + (n % per) * (NW + COL_GAP), y: y + BOX_HEAD + Math.floor(n / per) * (NH + ROW_GAP) }),
    )
    bottom = box.y + box.h
  }

  return {
    pos,
    cols: keys.length ? cols : [],
    paths,
    box,
    width,
    height: bottom + PAD,
  }
}
