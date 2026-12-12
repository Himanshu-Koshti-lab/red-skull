import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'
import { age, podHealth, type Connection, type Health, type PodSummary, type ScaledDown } from '../api'
import { versionsOf } from '../format'
import { PodActions, ScaleUp, type Notify } from './Actions'

/*
 * Graph view of the landing page, drawn as a "space" map you can pan, zoom and rearrange:
 *   namespace = big circle, app = small circle inside it, pod = dot inside its app (coloured by health),
 *   arrow = app A is configured (env vars / ConfigMaps, see ConnectionService) to reach app B.
 * Helpers sit on their app's rim as small "moons" instead of being apps of their own: a native sidecar (solid, inside
 * the app's pod) or a companion workload such as <app>-pgaas-agent (dashed ring, its own pod). Their connections start
 * at the moon and are drawn faint until the app is in focus, so the real app-to-app links stand out.
 * A small simulation keeps circles apart; dragged circles stay where they are dropped. Apps outside the
 * current filter that a visible app connects to are drawn faded. Clicking shows details bottom right.
 */

interface Props {
  /** Pods after the namespace and search filters. */
  pods: PodSummary[]
  /** Workloads at 0 replicas (same filters): drawn as empty, dashed apps. */
  scaledDown: ScaledDown[]
  /** Every pod, for apps at the other end of a connection. */
  allPods: PodSummary[]
  connections: Connection[] | null
  loading: boolean
  error: string | null
  /** Selected namespaces; empty = all. */
  namespaces: string[]
  selected: { ns: string; name: string } | null
  onSelect: (p: PodSummary) => void
  /** '' = all; additive adds or removes one namespace, else shows only it. */
  onPickNs: (ns: string, additive?: boolean) => void
  search: string
  onSearch: (q: string) => void
  compact: boolean
  /** Show restart / scale / delete pod in the details panel. */
  canAct: boolean
  notify: Notify
  onChanged: () => void
}

interface AppM {
  key: string
  ns: string
  app: string
  pods: PodSummary[]
  health: Health
  ghost: boolean
  r: number
  /** Room the app needs, label included (it sits under the circle). */
  room: number
  /** "0.14.1", or "0.14.0 / 0.14.1" while pods run different versions. */
  version: string
  mixed: boolean
  /** Its workloads at 0 replicas; an app with no pods has only these. */
  scaled: ScaledDown[]
  /** Sidecars in its pods and companion workloads (<app>-…-agent), drawn as moons on the rim. */
  helpers: Helper[]
}

interface Helper {
  name: string
  /** sidecar: a container in the app's own pods. pod: a workload of its own (e.g. <app>-pgaas-agent). */
  kind: 'sidecar' | 'pod'
  health: Health
  /** The companion workload's pods (empty for a sidecar). */
  pods: PodSummary[]
}

interface NsM {
  ns: string
  apps: AppM[]
  ghost: boolean
  health: Health
  r: number
}

interface Edge {
  key: string
  from: AppM
  to: AppM
  c: Connection
  /** The moon the connection starts at, when a helper holds it rather than the app itself. */
  helper: Helper | null
}

interface Model {
  nss: Map<string, NsM>
  apps: Map<string, AppM>
  edges: Edge[]
}

/** Simulation bodies. Namespaces live in world coordinates; apps relative to their namespace's centre. */
interface Body {
  x: number
  y: number
  vx: number
  vy: number
  r: number
  pinned: boolean
}
interface Sim {
  ns: Map<string, Body>
  apps: Map<string, Body & { ns: string; room: number }>
  alpha: number
  /** Canvas width / height: gravity pulls harder vertically on a wide canvas, so the map fills it. */
  aspect: number
}
interface View {
  tx: number
  ty: number
  k: number
}
interface Snap {
  ns: Map<string, { x: number; y: number }>
  apps: Map<string, { x: number; y: number }>
  view: View
}

type Selection = { kind: 'ns'; ns: string } | { kind: 'app'; key: string } | { kind: 'pod'; key: string; pod: string } | null
type Drag = {
  kind: 'pan' | 'ns' | 'app'
  id: string
  pod?: string
  sx: number
  sy: number
  ox: number
  oy: number
  moved: boolean
}

const SEVERITY: Record<Health, number> = { bad: 3, warn: 2, ok: 1, idle: 0 }
const GOLDEN = Math.PI * (3 - Math.sqrt(5))
const POD_R = 3.8
const MOON_R = 4.8
const NS_GAP = 48
const APP_GAP = 18
const keyOf = (ns: string, app: string) => `${ns}/${app}`
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
const worst = (list: Health[]) => list.reduce<Health>((h, x) => (SEVERITY[x] > SEVERITY[h] ? x : h), 'idle')
const short = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s)

export default function AppGraph(props: Props) {
  const { pods, scaledDown, allPods, connections, loading, error, namespaces, selected, onSelect, onPickNs, search, onSearch, compact, canAct, notify, onChanged } = props
  const nsKey = namespaces.join(',')

  const model = useMemo(() => buildModel(pods, scaledDown, allPods, connections ?? []), [pods, scaledDown, allPods, connections])
  const stars = useMemo(() => starField(), [])

  const wrap = useRef<HTMLDivElement>(null)
  const svg = useRef<SVGSVGElement>(null)
  const sim = useRef<Sim>({ ns: new Map(), apps: new Map(), alpha: 0, aspect: 1.8 })
  const view = useRef<View>({ tx: 0, ty: 0, k: 1 })
  const size = useRef({ w: 0, h: 0 })
  const modelRef = useRef(model)
  const drag = useRef<Drag | null>(null)
  const raf = useRef(0)
  const fitKey = useRef<string | null>(null)

  const [snap, setSnap] = useState<Snap | null>(null)
  const [hover, setHover] = useState<string | null>(null)
  const [sel, setSel] = useState<Selection>(null)

  /** Copies the simulation into React state, for rendering. */
  const publish = useCallback(() => {
    const s = sim.current
    const ns = new Map<string, { x: number; y: number }>()
    const apps = new Map<string, { x: number; y: number }>()
    for (const [id, b] of s.ns) ns.set(id, { x: b.x, y: b.y })
    for (const [id, a] of s.apps) {
      const n = s.ns.get(a.ns)
      if (n) apps.set(id, { x: n.x + a.x, y: n.y + a.y })
    }
    setSnap({ ns, apps, view: { ...view.current } })
  }, [])

  const fit = useCallback(() => {
    const { w, h } = size.current
    const bodies = [...sim.current.ns.values()]
    if (!w || !h || bodies.length === 0) return false
    const minX = Math.min(...bodies.map((b) => b.x - b.r))
    const maxX = Math.max(...bodies.map((b) => b.x + b.r))
    const minY = Math.min(...bodies.map((b) => b.y - b.r - 26)) // namespace labels sit above the circles
    const maxY = Math.max(...bodies.map((b) => b.y + b.r))
    const k = clamp(Math.min(w / (maxX - minX + 80), h / (maxY - minY + 80)), 0.15, 1.6)
    view.current = { k, tx: w / 2 - ((minX + maxX) / 2) * k, ty: h / 2 - ((minY + maxY) / 2) * k }
    return true
  }, [])

  /** Runs the simulation until it settles (or while something is being dragged). */
  const run = useCallback(() => {
    if (raf.current) return
    const step = () => {
      const s = sim.current
      if (drag.current && drag.current.kind !== 'pan') s.alpha = Math.max(s.alpha, 0.25)
      tick(s, modelRef.current, s.alpha)
      s.alpha *= 0.95
      publish()
      raf.current = s.alpha > 0.008 ? requestAnimationFrame(step) : 0
    }
    raf.current = requestAnimationFrame(step)
  }, [publish])

  useEffect(() => () => cancelAnimationFrame(raf.current), [])

  // Keep the simulation in step with the data: place new circles, drop gone ones, keep everything else put.
  useLayoutEffect(() => {
    modelRef.current = model
    const s = sim.current
    let changed = false
    for (const id of [...s.ns.keys()]) {
      if (model.nss.has(id)) continue
      s.ns.delete(id)
      changed = true
    }
    for (const id of [...s.apps.keys()]) {
      if (model.apps.has(id)) continue
      s.apps.delete(id)
      changed = true
    }
    for (const n of model.nss.values()) {
      const b = s.ns.get(n.ns)
      if (b) {
        if (b.r !== n.r) {
          b.r = n.r
          changed = true
        }
        continue
      }
      const i = s.ns.size
      const d = i === 0 ? 0 : 230 * Math.sqrt(i)
      s.ns.set(n.ns, { x: Math.cos(i * GOLDEN) * d, y: Math.sin(i * GOLDEN) * d, vx: 0, vy: 0, r: n.r, pinned: false })
      changed = true
    }
    for (const n of model.nss.values()) {
      n.apps.forEach((a, j) => {
        const b = s.apps.get(a.key)
        if (b) {
          b.r = a.r
          b.room = a.room
          return
        }
        const d = n.apps.length === 1 ? 0 : n.r * 0.5 * Math.sqrt((j + 0.5) / n.apps.length)
        s.apps.set(a.key, { ns: a.ns, room: a.room, x: Math.cos(j * GOLDEN) * d, y: Math.sin(j * GOLDEN) * d, vx: 0, vy: 0, r: a.r, pinned: false })
        changed = true
      })
    }

    // A new filter gets a fresh, settled and fitted layout; data refreshes only nudge what changed.
    const key = `${nsKey}|${search}`
    if (fitKey.current !== key) {
      for (let i = 0; i < 320; i++) tick(s, model, 1 - i / 320)
      s.alpha = 0
      if (fit()) fitKey.current = key
      requestAnimationFrame(publish)
    } else if (changed) {
      s.alpha = Math.max(s.alpha, 0.4)
      run()
    } else {
      requestAnimationFrame(publish)
    }
  }, [model, nsKey, search, fit, run, publish])

  // Canvas size; the first time it is known, fit the layout into it.
  useEffect(() => {
    const el = wrap.current
    if (!el) return
    const ro = new ResizeObserver(([e]) => {
      size.current = { w: e.contentRect.width, h: e.contentRect.height }
      if (e.contentRect.height > 0) sim.current.aspect = clamp(e.contentRect.width / e.contentRect.height, 0.6, 3)
      if (fitKey.current === null && fit()) fitKey.current = `${nsKey}|${search}`
      publish()
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [fit, publish, nsKey, search])

  const zoomAt = useCallback(
    (mx: number, my: number, factor: number) => {
      const v = view.current
      const k = clamp(v.k * factor, 0.15, 4)
      view.current = { k, tx: mx - (mx - v.tx) * (k / v.k), ty: my - (my - v.ty) * (k / v.k) }
      publish()
    },
    [publish],
  )

  // Wheel zoom around the cursor (a native listener, so the page doesn't scroll).
  useEffect(() => {
    const el = svg.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      const rect = el.getBoundingClientRect()
      zoomAt(e.clientX - rect.left, e.clientY - rect.top, Math.exp(-e.deltaY * 0.0015))
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [zoomAt])

  const startDrag = (e: ReactPointerEvent, kind: Drag['kind'], id: string, pod?: string) => {
    e.stopPropagation()
    if (e.button !== 0) return
    svg.current?.setPointerCapture(e.pointerId)
    const origin = kind === 'pan' ? { x: view.current.tx, y: view.current.ty } : kind === 'ns' ? sim.current.ns.get(id) : sim.current.apps.get(id)
    if (!origin) return
    drag.current = { kind, id, pod, sx: e.clientX, sy: e.clientY, ox: origin.x, oy: origin.y, moved: false }
  }

  const onMove = (e: ReactPointerEvent) => {
    const d = drag.current
    if (!d) return
    const dx = e.clientX - d.sx
    const dy = e.clientY - d.sy
    if (!d.moved && Math.hypot(dx, dy) < 4) return
    d.moved = true
    const k = view.current.k
    if (d.kind === 'pan') {
      view.current = { ...view.current, tx: d.ox + dx, ty: d.oy + dy }
      publish()
      return
    }
    if (d.kind === 'ns') {
      const b = sim.current.ns.get(d.id)
      if (!b) return
      Object.assign(b, { x: d.ox + dx / k, y: d.oy + dy / k, vx: 0, vy: 0, pinned: true })
    } else {
      const a = sim.current.apps.get(d.id)
      const n = a && sim.current.ns.get(a.ns)
      if (!a || !n) return
      Object.assign(a, { x: d.ox + dx / k, y: d.oy + dy / k, vx: 0, vy: 0, pinned: true })
      contain(a, n.r)
    }
    sim.current.alpha = Math.max(sim.current.alpha, 0.25)
    run()
  }

  const onUp = () => {
    const d = drag.current
    drag.current = null
    if (!d || d.moved) return
    // A click, not a drag: select what was clicked.
    if (d.kind === 'pan') setSel(null)
    else if (d.kind === 'ns') setSel({ kind: 'ns', ns: d.id })
    else if (d.pod) setSel({ kind: 'pod', key: d.id, pod: d.pod })
    else setSel({ kind: 'app', key: d.id })
  }

  const resetLayout = () => {
    sim.current = { ns: new Map(), apps: new Map(), alpha: 0, aspect: sim.current.aspect }
    fitKey.current = null
    setSel(null)
    // Re-run the sync effect's placement with the same model.
    const s = sim.current
    const m = modelRef.current
    ;[...m.nss.values()].forEach((n, i) => {
      const d = i === 0 ? 0 : 230 * Math.sqrt(i)
      s.ns.set(n.ns, { x: Math.cos(i * GOLDEN) * d, y: Math.sin(i * GOLDEN) * d, vx: 0, vy: 0, r: n.r, pinned: false })
      n.apps.forEach((a, j) => {
        const r = n.apps.length === 1 ? 0 : n.r * 0.5 * Math.sqrt((j + 0.5) / n.apps.length)
        s.apps.set(a.key, { ns: a.ns, room: a.room, x: Math.cos(j * GOLDEN) * r, y: Math.sin(j * GOLDEN) * r, vx: 0, vy: 0, r: a.r, pinned: false })
      })
    })
    for (let i = 0; i < 320; i++) tick(s, m, 1 - i / 320)
    if (fit()) fitKey.current = `${nsKey}|${search}`
    publish()
  }

  const openApp = (a: AppM) => {
    const p = [...a.pods].sort((x, y) => SEVERITY[podHealth(y)] - SEVERITY[podHealth(x)] || x.name.localeCompare(y.name))[0]
    if (p) openPod(p)
  }
  const openPod = (p: PodSummary) => {
    if (namespaces.length && !namespaces.includes(p.namespace)) onPickNs(p.namespace, true)
    onSelect(p)
  }

  // Hover (or else the selection) lights up an app's connections.
  const focusKey = hover ?? (sel && sel.kind !== 'ns' ? sel.key : null)
  const related = useMemo(() => {
    if (!focusKey) return null
    const nodes = new Set([focusKey])
    const edges = new Set<string>()
    for (const e of model.edges) {
      if (e.from.key === focusKey || e.to.key === focusKey) {
        edges.add(e.key)
        nodes.add(e.from.key)
        nodes.add(e.to.key)
      }
    }
    return { nodes, edges }
  }, [focusKey, model.edges])

  const v = snap?.view ?? { tx: 0, ty: 0, k: 1 }
  const visibleNs = [...model.nss.values()].filter((n) => !n.ghost)
  const visibleApps = [...model.apps.values()].filter((a) => !a.ghost).length

  return (
    <section className="app-graph card">
      <div className="list-head">
        <div className="search-box">
          <span className="search-icon">⌕</span>
          <input
            placeholder={compact ? 'Filter pods…' : 'Filter by pod, namespace, status, node or image…'}
            value={search}
            onChange={(e) => onSearch(e.target.value)}
          />
          {search && (
            <button className="icon" onClick={() => onSearch('')} title="Clear filter">
              ✕
            </button>
          )}
        </div>
        {!compact && (
          <span className="muted small">
            {visibleNs.length} namespaces · {visibleApps} apps · {pods.length} pods · {model.edges.length} connection
            {model.edges.length === 1 ? '' : 's'}
          </span>
        )}
        <span className="spacer" />
        {!compact && <span className="muted small">drag to move · scroll to zoom · click for details</span>}
      </div>
      {error && <div className="banner bad">Failed to load connections: {error}</div>}

      <div className="graph-wrap space" ref={wrap}>
        {pods.length === 0 && scaledDown.length === 0 && <div className="space-empty">{loading ? 'Loading…' : 'No pods match.'}</div>}
        <svg
          ref={svg}
          className="space-svg"
          onPointerDown={(e) => startDrag(e, 'pan', '')}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerCancel={() => (drag.current = null)}
          role="img"
          aria-label="App connectivity map"
        >
          <defs>
            {stars.map((layer, i) => (
              <pattern
                key={i}
                id={`stars-${i}`}
                width={layer.size}
                height={layer.size}
                patternUnits="userSpaceOnUse"
                patternTransform={`translate(${v.tx * layer.parallax} ${v.ty * layer.parallax})`}
              >
                {layer.stars.map((s, j) => (
                  <circle key={j} cx={s.x} cy={s.y} r={s.r} fill="#fff" opacity={s.o} />
                ))}
              </pattern>
            ))}
            <radialGradient id="ns-fill">
              <stop offset="0%" stopColor="#8b8bff" stopOpacity="0.10" />
              <stop offset="70%" stopColor="#6d5dfc" stopOpacity="0.06" />
              <stop offset="100%" stopColor="#6d5dfc" stopOpacity="0.16" />
            </radialGradient>
            <radialGradient id="app-fill">
              <stop offset="0%" stopColor="#ffffff" stopOpacity="0.10" />
              <stop offset="100%" stopColor="#ffffff" stopOpacity="0.03" />
            </radialGradient>
            <marker id="sp-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
              <path d="M0,1 L9,5 L0,9 z" className="sp-arrow" />
            </marker>
          </defs>

          {stars.map((_, i) => (
            <rect key={i} width="100%" height="100%" fill={`url(#stars-${i})`} pointerEvents="none" />
          ))}

          {snap && (
            <g transform={`translate(${v.tx},${v.ty}) scale(${v.k})`} className={related ? 'sp-focus' : ''}>
              {[...model.nss.values()].map((n) => {
                const p = snap.ns.get(n.ns)
                if (!p) return null
                const isSel = sel?.kind === 'ns' && sel.ns === n.ns
                return (
                  <g
                    key={n.ns}
                    className={`sp-ns ${n.health} ${n.ghost ? 'ghost' : ''} ${isSel ? 'sel' : ''} ${namespaces.includes(n.ns) ? 'filtered' : ''}`}
                    transform={`translate(${p.x},${p.y})`}
                    onPointerDown={(e) => startDrag(e, 'ns', n.ns)}
                  >
                    <circle className="sp-ns-glow" r={n.r + 6} />
                    <circle className="sp-ns-body" r={n.r} />
                    <text className="sp-ns-label" y={-n.r - 10} textAnchor="middle">
                      {n.ns}
                    </text>
                  </g>
                )
              })}

              {model.edges.map((e) => {
                const a = snap.apps.get(e.from.key)
                const b = snap.apps.get(e.to.key)
                if (!a || !b) return null
                const m = e.helper ? moonPos(e.from, e.helper) : null
                const d = m ? curve(a.x + m.x, a.y + m.y, MOON_R, b.x, b.y, e.to.r) : curve(a.x, a.y, e.from.r, b.x, b.y, e.to.r)
                return (
                  <path
                    key={e.key}
                    d={d}
                    className={`sp-edge ${e.helper ? 'helper' : ''} ${related?.edges.has(e.key) ? 'hot' : related ? 'dim' : ''}`}
                    markerEnd="url(#sp-arrow)"
                  >
                    <title>{`${e.helper ? `${e.from.app} · ${e.helper.name} (${e.helper.kind === 'sidecar' ? 'sidecar' : 'own pod'})` : e.from.app} → ${e.to.app}\nfound in: ${e.c.via.join(', ')}`}</title>
                  </path>
                )
              })}

              {[...model.apps.values()].map((a) => {
                const p = snap.apps.get(a.key)
                if (!p) return null
                const isSel = sel?.kind === 'app' && sel.key === a.key
                return (
                  <g
                    key={a.key}
                    className={`sp-app ${a.health} ${a.ghost ? 'ghost' : ''} ${a.pods.length === 0 ? 'scaled-zero' : ''} ${isSel ? 'sel' : ''} ${related && !related.nodes.has(a.key) ? 'dim' : ''}`}
                    transform={`translate(${p.x},${p.y})`}
                    onPointerDown={(e) => startDrag(e, 'app', a.key)}
                    onPointerEnter={() => setHover(a.key)}
                    onPointerLeave={() => setHover(null)}
                    onDoubleClick={() => openApp(a)}
                  >
                    <circle className="sp-app-body" r={a.r} />
                    {a.pods.map((pod, i) => {
                      const pos = podPos(i, a.pods.length, a.r)
                      const isPodSel = (sel?.kind === 'pod' && sel.pod === pod.name && sel.key === a.key) || (selected?.ns === pod.namespace && selected.name === pod.name)
                      return (
                        <circle
                          key={pod.name}
                          className={`sp-pod ${podHealth(pod)} ${isPodSel ? 'sel' : ''}`}
                          cx={pos.x}
                          cy={pos.y}
                          r={POD_R}
                          onPointerDown={(e) => startDrag(e, 'app', a.key, pod.name)}
                        />
                      )
                    })}
                    {a.helpers.map((h) => {
                      const m = moonPos(a, h)
                      return (
                        <g key={h.name} className={`sp-moon ${h.kind} ${h.health}`}>
                          {h.kind === 'pod' && <line className="sp-tether" x1={(m.x * a.r) / m.d} y1={(m.y * a.r) / m.d} x2={m.x} y2={m.y} />}
                          <circle cx={m.x} cy={m.y} r={MOON_R} />
                          <title>{`${h.name} · ${h.kind === 'sidecar' ? 'sidecar in the same pod' : `own pod${h.pods.length === 1 ? '' : 's'} (${h.pods.length})`}`}</title>
                        </g>
                      )
                    })}
                    <text className="sp-app-label" y={a.r + 12} textAnchor="middle">
                      {short(a.app, 22)}
                    </text>
                    {a.pods.length === 0 && (
                      <text className="sp-app-zero" y={4} textAnchor="middle">
                        0
                      </text>
                    )}
                    {(a.version || a.pods.length === 0) && (
                      <text className={`sp-app-version ${a.mixed ? 'mixed' : ''}`} y={a.r + 24} textAnchor="middle">
                        {a.pods.length === 0 ? short(`${a.version ? `${a.version} · ` : ''}scaled to 0`, 26) : short(a.version, 24)}
                      </text>
                    )}
                  </g>
                )
              })}
            </g>
          )}
        </svg>

        <div className="space-controls">
          <button onClick={() => zoomAt(size.current.w / 2, size.current.h / 2, 1.25)} title="Zoom in">
            +
          </button>
          <button onClick={() => zoomAt(size.current.w / 2, size.current.h / 2, 0.8)} title="Zoom out">
            −
          </button>
          <button onClick={() => (fit(), publish())} title="Fit everything">
            ⤢
          </button>
          <button onClick={resetLayout} title="Reset the layout (undo dragging)">
            ↺
          </button>
          <span className="space-zoom">{Math.round(v.k * 100)}%</span>
        </div>
        <div className="space-legend">
          <span>
            <i className="lg-ns" /> namespace
          </span>
          <span>
            <i className="lg-app" /> app
          </span>
          <span>
            <i className="lg-pod" /> pod
          </span>
          <span title="A container in the app's own pod (restartPolicy: Always)">
            <i className="lg-moon" /> sidecar
          </span>
          <span title="A companion workload in its own pod, e.g. <app>-pgaas-agent">
            <i className="lg-moon pod" /> helper pod
          </span>
          <span title="Read from env vars and ConfigMaps (Secrets are not read). Not live traffic.">
            <i className="lg-edge" /> configured connection
          </span>
          <span title="A connection a sidecar or helper pod holds, not the app itself">
            <i className="lg-edge helper" /> via helper
          </span>
        </div>

        {sel && (
          <InfoPanel
            sel={sel}
            model={model}
            namespaces={namespaces}
            onClose={() => setSel(null)}
            onPickNs={onPickNs}
            onOpenPod={openPod}
            onSelect={setSel}
            actions={canAct ? { notify, onChanged } : null}
          />
        )}
      </div>
    </section>
  )
}

/* ---------------------------------------------------------------- info panel (bottom right) */

function InfoPanel({
  sel,
  model,
  namespaces,
  onClose,
  onPickNs,
  onOpenPod,
  onSelect,
  actions,
}: {
  sel: NonNullable<Selection>
  model: Model
  namespaces: string[]
  onClose: () => void
  onPickNs: (ns: string, additive?: boolean) => void
  onOpenPod: (p: PodSummary) => void
  onSelect: (s: Selection) => void
  /** Set when the user may act (ADMIN, actions on). */
  actions: { notify: Notify; onChanged: () => void } | null
}) {
  let body: ReactNode = null
  if (sel.kind === 'ns') {
    const n = model.nss.get(sel.ns)
    if (!n) return null
    const pods = n.apps.flatMap((a) => a.pods)
    const out = model.edges.filter((e) => e.from.ns === n.ns && e.to.ns !== n.ns).length
    const inc = model.edges.filter((e) => e.to.ns === n.ns && e.from.ns !== n.ns).length
    body = (
      <>
        <Head kind="Namespace" name={n.ns} health={n.health} onClose={onClose} />
        <Facts items={[['Apps', n.apps.length], ['Pods', pods.length], ['Healthy', count(pods, 'ok')], ['Pending', count(pods, 'warn')], ['Failing', count(pods, 'bad')], ['Links out / in', `${out} / ${inc}`]]} />
        <div className="ip-sec">
          <div className="ip-k">Apps</div>
          <div className="ip-list">
            {n.apps.map((a) => (
              <button key={a.key} className="ip-row" onClick={() => onSelect({ kind: 'app', key: a.key })}>
                <span className={`dot small ${a.health}`} />
                <span className="ip-name">{a.app}</span>
                <span className="ip-dim">{a.pods.length} pod{a.pods.length === 1 ? '' : 's'}</span>
              </button>
            ))}
          </div>
        </div>
        <div className="ip-actions">
          {namespaces.length === 1 && namespaces[0] === n.ns ? (
            <button onClick={() => onPickNs('')}>Show all namespaces</button>
          ) : (
            <button onClick={() => onPickNs(n.ns)}>Show only this</button>
          )}
          {namespaces.length > 0 && !(namespaces.length === 1 && namespaces[0] === n.ns) && (
            <button onClick={() => onPickNs(n.ns, true)}>{namespaces.includes(n.ns) ? 'Remove from view' : 'Add to view'}</button>
          )}
        </div>
      </>
    )
  } else {
    const a = model.apps.get(sel.key)
    if (!a) return null
    if (sel.kind === 'pod') {
      const p = a.pods.find((x) => x.name === sel.pod)
      if (!p) return null
      body = (
        <>
          <Head kind="Pod" name={p.name} health={podHealth(p)} onClose={onClose} />
          <Facts
            items={[
              ['Status', p.status],
              ['Version', p.version ?? '—'],
              ['Ready', `${p.readyContainers}/${p.totalContainers}`],
              ['Restarts', p.restarts],
              ['Age', age(p.createdAt)],
              ['Node', p.node ?? '—'],
              ['IP', p.podIp ?? '—'],
            ]}
          />
          <div className="ip-line ip-dim">
            app{' '}
            <button className="ip-link" onClick={() => onSelect({ kind: 'app', key: a.key })}>
              {a.app}
            </button>{' '}
            · namespace{' '}
            <button className="ip-link" onClick={() => onSelect({ kind: 'ns', ns: a.ns })}>
              {a.ns}
            </button>
          </div>
          <div className="ip-actions">
            {actions && (
              <PodActions
                pod={p}
                show={['restart-pod', 'delete']}
                podCount={a.pods.filter((x) => x.workloadKind === p.workloadKind && x.workloadName === p.workloadName).length}
                notify={actions.notify}
                onDone={actions.onChanged}
                onDeleted={() => onSelect({ kind: 'app', key: a.key })}
                compact
              />
            )}
            <button className="primary" onClick={() => onOpenPod(p)}>
              Open pod details
            </button>
          </div>
        </>
      )
    } else {
      const out = model.edges.filter((e) => e.from.key === a.key)
      const inc = model.edges.filter((e) => e.to.key === a.key)
      body = (
        <>
          <Head kind="App" name={a.app} health={a.health} onClose={onClose} />
          {a.version && (
            <div className="ip-version">
              <span className="ip-k">Version</span>
              {a.pods.length === 0 && <span className="tag version">{a.version}</span>}
              {versionsOf(a.pods).map((v) => (
                <span key={v.version} className={`tag version ${a.mixed ? 'mixed' : ''}`}>
                  {v.version}
                  {a.mixed && <span className="version-n">×{v.count}</span>}
                </span>
              ))}
            </div>
          )}
          <div className="ip-line ip-dim">
            namespace{' '}
            <button className="ip-link" onClick={() => onSelect({ kind: 'ns', ns: a.ns })}>
              {a.ns}
            </button>
            {a.ghost ? ' · outside the current filter' : ''}
          </div>
          {a.scaled.length > 0 && (
            <div className="ip-sec">
              <div className="ip-k">Scaled to 0</div>
              {a.scaled.map((w) => (
                <div key={w.name} className="ip-actions">
                  <span className="ip-dim ip-workload">
                    {w.kind} {w.name}: no pods
                  </span>
                  {actions && <ScaleUp w={w} notify={actions.notify} onDone={actions.onChanged} />}
                </div>
              ))}
            </div>
          )}
          {a.pods.length > 0 && <div className="ip-sec">
            <div className="ip-k">Pods</div>
            <div className="ip-list">
              {a.pods.map((p) => (
                <button key={p.name} className="ip-row" onClick={() => onSelect({ kind: 'pod', key: a.key, pod: p.name })}>
                  <span className={`dot small ${podHealth(p)}`} />
                  <span className="ip-name">{p.name}</span>
                  {a.mixed && <span className="ip-dim">{p.version}</span>}
                  <span className="ip-dim">{p.status}</span>
                </button>
              ))}
            </div>
          </div>}
          {a.helpers.length > 0 && (
            <div className="ip-sec">
              <div className="ip-k">Helpers</div>
              <div className="ip-list">
                {a.helpers.map((h) => (
                  <div key={h.name} className="ip-row static">
                    <span className={`dot small ${h.health}`} />
                    <span className="ip-name">{h.name}</span>
                    <span className="tag">{h.kind === 'sidecar' ? 'sidecar' : 'own pod'}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
          {out.length > 0 && (
            <div className="ip-sec">
              <div className="ip-k">Connects to</div>
              {out.map((e) => (
                <div key={e.key} className="ip-conn" title={`${e.c.services.join(', ')}\nfound in: ${e.c.via.join(', ')}`}>
                  → <b>{e.to.app}</b>
                  <span className="ip-dim">
                    {e.to.ns !== a.ns ? ` (${e.to.ns})` : ''} {e.helper ? `from ${e.helper.name}` : `via ${e.c.via.slice(0, 2).join(', ')}`}
                  </span>
                </div>
              ))}
            </div>
          )}
          {inc.length > 0 && (
            <div className="ip-sec">
              <div className="ip-k">Used by</div>
              {inc.map((e) => (
                <div key={e.key} className="ip-conn" title={`found in: ${e.c.via.join(', ')}`}>
                  ← <b>{e.from.app}</b>
                  <span className="ip-dim">{e.from.ns !== a.ns ? ` (${e.from.ns})` : ''}</span>
                </div>
              ))}
            </div>
          )}
          {out.length === 0 && inc.length === 0 && <div className="ip-sec ip-dim">No configured connections</div>}
          {actions && <AppActions app={a} actions={actions} />}
        </>
      )
    }
  }
  return (
    <ResizablePanel>
      {body}
    </ResizablePanel>
  )
}

const PANEL_KEY = 'redskull.graph.panel'
const PANEL_W = 300

/** The info panel sits bottom right; drag its left edge, top edge or top-left corner to resize it. */
function ResizablePanel({ children }: { children: ReactNode }) {
  const [size, setSize] = useState<{ w: number; h: number | null }>(() => {
    try {
      const s = JSON.parse(localStorage.getItem(PANEL_KEY) ?? 'null')
      if (s && typeof s.w === 'number') return { w: s.w, h: typeof s.h === 'number' ? s.h : null }
    } catch {
      /* ignore */
    }
    return { w: PANEL_W, h: null }
  })
  const box = useRef<HTMLDivElement>(null)
  const resize = useRef<{ x: number; y: number; w: number; h: number; dx: boolean; dy: boolean } | null>(null)

  useEffect(() => {
    localStorage.setItem(PANEL_KEY, JSON.stringify(size))
  }, [size])

  const start = (e: ReactPointerEvent, dx: boolean, dy: boolean) => {
    e.stopPropagation()
    e.preventDefault()
    const el = box.current
    if (!el) return
    ;(e.target as Element).setPointerCapture(e.pointerId)
    resize.current = { x: e.clientX, y: e.clientY, w: el.offsetWidth, h: el.offsetHeight, dx, dy }
  }
  const move = (e: ReactPointerEvent) => {
    const r = resize.current
    const parent = box.current?.parentElement
    if (!r || !parent) return
    const maxW = parent.clientWidth - 24
    const maxH = parent.clientHeight - 24
    setSize((s) => ({
      w: r.dx ? clamp(r.w - (e.clientX - r.x), 240, maxW) : s.w,
      h: r.dy ? clamp(r.h - (e.clientY - r.y), 140, maxH) : s.h,
    }))
  }
  const end = () => {
    resize.current = null
  }
  const reset = () => setSize({ w: PANEL_W, h: null })
  const handle = (cls: string, dx: boolean, dy: boolean, title: string) => (
    <div
      className={`ip-resize ${cls}`}
      title={`${title} (double-click to reset)`}
      onPointerDown={(e) => start(e, dx, dy)}
      onPointerMove={move}
      onPointerUp={end}
      onPointerCancel={end}
      onDoubleClick={reset}
    />
  )

  return (
    <div
      ref={box}
      className="info-panel"
      style={{ width: size.w, height: size.h ?? undefined }}
      onPointerDown={(e) => e.stopPropagation()}
    >
      {handle('left', true, false, 'Drag to resize')}
      {handle('top', false, true, 'Drag to resize')}
      {handle('corner', true, true, 'Drag to resize')}
      <div className="ip-content">{children}</div>
    </div>
  )
}

/** Restart / scale for an app, when all its pods belong to one workload. */
function AppActions({ app, actions }: { app: AppM; actions: { notify: Notify; onChanged: () => void } }) {
  const workloads = new Set(app.pods.map((p) => `${p.workloadKind}/${p.workloadName}`))
  if (workloads.size !== 1 || app.pods.length === 0) return null
  const p = app.pods[0]
  return (
    <div className="ip-actions">
      <span className="ip-dim ip-workload">
        {p.workloadKind} {p.workloadName}
      </span>
      <PodActions pod={p} show={['restart', 'scale']} podCount={app.pods.length} notify={actions.notify} onDone={actions.onChanged} compact />
    </div>
  )
}

function Head({ kind, name, health, onClose }: { kind: string; name: string; health: Health; onClose: () => void }) {
  return (
    <div className="ip-head">
      <span className={`dot ${health}`} />
      <div className="ip-title">
        <div className="ip-kind">{kind}</div>
        <div className="ip-main" title={name}>
          {name}
        </div>
      </div>
      <button className="icon" onClick={onClose} title="Close">
        ✕
      </button>
    </div>
  )
}

function Facts({ items }: { items: [string, string | number][] }) {
  return (
    <div className="ip-facts">
      {items.map(([k, v]) => (
        <div key={k}>
          <span className="ip-k">{k}</span>
          <span className="ip-v">{v}</span>
        </div>
      ))}
    </div>
  )
}

const count = (pods: PodSummary[], h: Health) => pods.filter((p) => podHealth(p) === h).length

/* ---------------------------------------------------------------- model, layout, simulation */

function buildModel(pods: PodSummary[], scaledDown: ScaledDown[], allPods: PodSummary[], connections: Connection[]): Model {
  const group = (list: PodSummary[]) => {
    const m = new Map<string, PodSummary[]>()
    for (const p of list) {
      const k = keyOf(p.namespace, p.app)
      const arr = m.get(k)
      if (arr) arr.push(p)
      else m.set(k, [p])
    }
    return m
  }
  // Companion workloads (<app>-pgaas-agent, <app>-agent, …) are folded into their app as helper moons.
  const fold = companions([...allPods.map((p) => p.app ? keyOf(p.namespace, p.app) : ''), ...scaledDown.map((w) => keyOf(w.namespace, w.app))])
  const helperPods = new Map<string, PodSummary[]>()
  for (const p of allPods) {
    const k = keyOf(p.namespace, p.app)
    if (!fold.has(k)) continue
    const arr = helperPods.get(k)
    if (arr) arr.push(p)
    else helperPods.set(k, [p])
  }
  const visible = group(pods.filter((p) => !fold.has(keyOf(p.namespace, p.app))))
  const everything = group(allPods.filter((p) => !fold.has(keyOf(p.namespace, p.app))))

  const apps = new Map<string, AppM>()
  const add = (key: string, list: PodSummary[], ghost: boolean, ns = list[0].namespace, app = list[0].app) => {
    const sorted = [...list].sort((a, b) => a.name.localeCompare(b.name))
    apps.set(key, {
      key,
      ns,
      app,
      pods: sorted,
      health: worst(list.map(podHealth)),
      ghost,
      r: 11 + 6 * Math.sqrt(list.length),
      room: 0,
      version: '',
      mixed: false,
      scaled: [],
      helpers: [],
    })
    const a = apps.get(key)!
    const vs = versionsOf(list)
    a.version = vs.map((v) => v.version).join(' / ')
    a.mixed = vs.length > 1
    a.room = Math.max(a.r + 8, Math.min(Math.max(a.app.length, a.version.length * 0.9), 22) * 3.4 + 6)
  }
  for (const [k, list] of visible) add(k, list, false)
  // Apps at 0 replicas: an empty circle (or the scaled-down workload noted on an app that still has pods).
  for (const w of scaledDown) {
    const k = keyOf(w.namespace, w.app)
    if (fold.has(k)) continue
    if (!apps.has(k)) {
      add(k, [], false, w.namespace, w.app)
      const a = apps.get(k)!
      a.version = w.version ?? ''
      a.room = Math.max(a.r + 8, Math.min(Math.max(a.app.length, 12 + a.version.length * 0.9), 26) * 3.4 + 6)
    }
    apps.get(k)!.scaled.push(w)
  }

  // A connection of a companion starts at its app; one held only by sidecars starts at the (first) sidecar.
  const owner = (k: string) => fold.get(k)?.base ?? k
  const used: { c: Connection; from: string; to: string; helper: string | null; kind: Helper['kind'] | null }[] = []
  for (const c of connections) {
    const rawFrom = keyOf(c.fromNamespace, c.fromApp)
    const a = owner(rawFrom)
    const b = owner(keyOf(c.toNamespace, c.toApp))
    if (a === b) continue
    if (!visible.has(a) && !visible.has(b)) continue
    if (!everything.has(a) || !everything.has(b)) continue
    for (const k of [a, b]) if (!apps.has(k)) add(k, everything.get(k)!, true)
    const companion = fold.get(rawFrom)
    const sidecar = !companion && !c.direct && c.sidecars?.length ? c.sidecars[0] : null
    used.push({ c, from: a, to: b, helper: companion?.name ?? sidecar, kind: companion ? 'pod' : sidecar ? 'sidecar' : null })
  }

  // Moons: sidecars found in the app's pods, then its companion workloads.
  for (const a of apps.values()) {
    const seen = new Map<string, Health>()
    for (const p of a.pods) {
      for (const c of p.containers ?? []) {
        if (!c.sidecar) continue
        const h: Health = c.ready ? 'ok' : c.state === 'running' ? 'warn' : 'bad'
        seen.set(c.name, worst([seen.get(c.name) ?? 'idle', h]))
      }
    }
    for (const [name, health] of seen) a.helpers.push({ name, kind: 'sidecar', health, pods: [] })
  }
  for (const [k, f] of fold) {
    const a = apps.get(f.base)
    if (!a) continue
    const list = helperPods.get(k) ?? []
    a.helpers.push({ name: f.name, kind: 'pod', health: list.length ? worst(list.map(podHealth)) : 'idle', pods: list })
  }
  // A failing helper makes its app look unhealthy too.
  for (const a of apps.values()) if (a.helpers.length) a.health = worst([a.health, ...a.helpers.map((h) => h.health)])
  // Moons stick out of the circle: give them room so neighbours keep clear.
  for (const a of apps.values()) if (a.helpers.length) a.room = Math.max(a.room, a.r + 9 + MOON_R + 6)

  const nss = new Map<string, NsM>()
  for (const a of [...apps.values()].sort((x, y) => x.ns.localeCompare(y.ns) || x.app.localeCompare(y.app))) {
    const n = nss.get(a.ns)
    if (n) n.apps.push(a)
    else nss.set(a.ns, { ns: a.ns, apps: [a], ghost: true, health: 'idle', r: 0 })
  }
  for (const n of nss.values()) {
    n.ghost = n.apps.every((a) => a.ghost)
    n.health = worst(n.apps.map((a) => a.health))
    const area = n.apps.reduce((s, a) => s + (a.room + APP_GAP / 2) ** 2, 0)
    n.r = n.apps.length === 1 ? Math.max(50, n.apps[0].room + 14) : Math.max(64, Math.sqrt(area) * 1.15 + 14)
  }

  const edges = new Map<string, Edge>()
  for (const u of used) {
    const from = apps.get(u.from)!
    const to = apps.get(u.to)!
    const helper = u.helper ? from.helpers.find((h) => h.name === u.helper && h.kind === u.kind) ?? null : null
    const key = `${from.key}>${to.key}${helper ? `@${helper.name}` : ''}`
    if (!edges.has(key)) edges.set(key, { key, from, to, c: u.c, helper })
  }
  return { nss, apps, edges: [...edges.values()] }
}

/**
 * Workloads that belong to another app in the same namespace: <base>-…-agent (pgaas-agent and the like). The longest
 * matching base wins, so "red-skull-pgaas-agent" goes to "red-skull", not to a "red" app.
 */
function companions(keys: string[]): Map<string, { base: string; name: string }> {
  const all = new Set(keys.filter(Boolean))
  const out = new Map<string, { base: string; name: string }>()
  for (const k of all) {
    const [ns, app] = [k.slice(0, k.indexOf('/')), k.slice(k.indexOf('/') + 1)]
    if (!app.endsWith('-agent')) continue
    let best = ''
    for (const other of all) {
      if (other === k || !other.startsWith(`${ns}/`)) continue
      const base = other.slice(ns.length + 1)
      if (app.startsWith(`${base}-`) && base.length > best.length && !base.endsWith('-agent')) best = base
    }
    if (best) out.set(k, { base: keyOf(ns, best), name: app.slice(best.length + 1) })
  }
  return out
}

/** Where a helper's moon sits, relative to its app's centre: on the rim from the top right, clockwise. */
function moonPos(a: AppM, h: Helper) {
  const i = a.helpers.indexOf(h)
  const angle = -Math.PI / 4 + i * 0.62
  const d = h.kind === 'sidecar' ? a.r : a.r + 9
  return { x: Math.cos(angle) * d, y: Math.sin(angle) * d, d }
}

/** One simulation step: namespaces keep apart and drift to the centre; apps keep apart inside their namespace. */
function tick(s: Sim, m: Model, alpha: number) {
  const nss = [...s.ns.entries()]
  for (let i = 0; i < nss.length; i++) {
    for (let j = i + 1; j < nss.length; j++) {
      const a = nss[i][1]
      const b = nss[j][1]
      const dx = b.x - a.x || 0.01
      const dy = b.y - a.y || 0.01
      const d = Math.hypot(dx, dy)
      const min = a.r + b.r + NS_GAP
      if (d >= min) continue
      const push = (min - d) / d
      const wa = a.pinned ? 0 : b.pinned ? 1 : 0.5
      const wb = b.pinned ? 0 : a.pinned ? 1 : 0.5
      a.x -= dx * push * wa
      a.y -= dy * push * wa
      b.x += dx * push * wb
      b.y += dy * push * wb
    }
  }
  // Namespaces linked by connections drift towards each other; everything drifts gently to the centre.
  for (const e of m.edges) {
    if (e.from.ns === e.to.ns) continue
    const a = s.ns.get(e.from.ns)
    const b = s.ns.get(e.to.ns)
    if (!a || !b) continue
    const dx = b.x - a.x
    const dy = b.y - a.y
    const d = Math.hypot(dx, dy) || 1
    const f = (Math.max(0, d - (a.r + b.r + NS_GAP * 1.6)) / d) * 0.03 * alpha
    a.vx += dx * f
    a.vy += dy * f
    b.vx -= dx * f
    b.vy -= dy * f
  }
  for (const [, b] of nss) {
    if (b.pinned) continue
    b.vx -= b.x * 0.012 * alpha
    b.vy -= b.y * 0.012 * alpha * s.aspect
    b.x += b.vx
    b.y += b.vy
    b.vx *= 0.55
    b.vy *= 0.55
  }

  // Connected apps lean towards each other (across namespaces: towards the side facing the other one), so links stay
  // short and cross less. Links held by helpers pull less: they are background detail.
  for (const e of m.edges) {
    const a = s.apps.get(e.from.key)
    const b = s.apps.get(e.to.key)
    const na = a && s.ns.get(a.ns)
    const nb = b && s.ns.get(b.ns)
    if (!a || !b || !na || !nb) continue
    const dx = nb.x + b.x - (na.x + a.x)
    const dy = nb.y + b.y - (na.y + a.y)
    const d = Math.hypot(dx, dy) || 1
    const f = (e.helper ? 0.06 : 0.3) * alpha
    if (!a.pinned) {
      a.vx += (dx / d) * f
      a.vy += (dy / d) * f
    }
    if (!b.pinned) {
      b.vx -= (dx / d) * f
      b.vy -= (dy / d) * f
    }
  }

  // Apps, per namespace, in coordinates relative to the namespace centre.
  for (const [id, n] of nss) {
    const apps = [...s.apps.values()].filter((a) => a.ns === id)
    for (let i = 0; i < apps.length; i++) {
      for (let j = i + 1; j < apps.length; j++) {
        const a = apps[i]
        const b = apps[j]
        const dx = b.x - a.x || 0.01
        const dy = b.y - a.y || 0.01
        const d = Math.hypot(dx, dy)
        // Side by side, labels need room; stacked, the circles do.
        const horizontal = Math.abs(dx) / d
        const min = (a.r + b.r + APP_GAP) * (1 - horizontal) + (a.room + b.room + 10) * horizontal + 28 * (1 - horizontal) // stacked: the name and version lines
        if (d >= min) continue
        const push = (min - d) / d
        const wa = a.pinned ? 0 : b.pinned ? 1 : 0.5
        const wb = b.pinned ? 0 : a.pinned ? 1 : 0.5
        a.x -= dx * push * wa
        a.y -= dy * push * wa
        b.x += dx * push * wb
        b.y += dy * push * wb
      }
    }
    for (const a of apps) {
      if (!a.pinned) {
        a.vx -= a.x * 0.007 * alpha
        a.vy -= a.y * 0.007 * alpha
        a.x += a.vx
        a.y += a.vy
        a.vx *= 0.55
        a.vy *= 0.55
      }
      contain(a, n.r)
    }
  }
}

/** Keeps an app inside its namespace circle. */
function contain(a: Body, nsR: number) {
  const max = Math.max(0, nsR - a.r - 8)
  const d = Math.hypot(a.x, a.y)
  if (d > max) {
    a.x = (a.x / d) * max
    a.y = (a.y / d) * max
  }
}

/** Pod dots inside an app circle: centred for one, else a sunflower spiral. */
function podPos(i: number, n: number, r: number) {
  if (n === 1) return { x: 0, y: 0 }
  const d = (r - POD_R - 3) * Math.sqrt((i + 0.5) / n)
  return { x: Math.cos(i * GOLDEN) * d, y: Math.sin(i * GOLDEN) * d }
}

/** A gentle curve between two circles, trimmed so the arrow head stops at the target's edge. */
function curve(ax: number, ay: number, ar: number, bx: number, by: number, br: number) {
  const dx = bx - ax
  const dy = by - ay
  const len = Math.hypot(dx, dy) || 1
  const ux = dx / len
  const uy = dy / len
  const x1 = ax + ux * (ar + 2)
  const y1 = ay + uy * (ar + 2)
  const x2 = bx - ux * (br + 3)
  const y2 = by - uy * (br + 3)
  const bend = Math.min(80, len * 0.18)
  const cx = (x1 + x2) / 2 - uy * bend
  const cy = (y1 + y2) / 2 + ux * bend
  return `M${x1.toFixed(1)},${y1.toFixed(1)} Q${cx.toFixed(1)},${cy.toFixed(1)} ${x2.toFixed(1)},${y2.toFixed(1)}`
}

/** Two tiling star layers (seeded, so they never jump); the far one moves less when panning. */
function starField() {
  let seed = 7
  const rand = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646
  const layer = (size: number, n: number, rMax: number, parallax: number) => ({
    size,
    parallax,
    stars: Array.from({ length: n }, () => ({ x: rand() * size, y: rand() * size, r: 0.3 + rand() * rMax, o: 0.25 + rand() * 0.6 })),
  })
  return [layer(420, 70, 0.6, 0.08), layer(640, 40, 1.1, 0.2)]
}
