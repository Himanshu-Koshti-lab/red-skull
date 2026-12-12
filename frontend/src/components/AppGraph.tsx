import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'
import { age, podHealth, type Connection, type Health, type PodSummary, type ScaledDown } from '../api'
import { versionsOf } from '../format'
import { PodActions, ScaleUp, type Notify } from './Actions'

/*
 * Graph view of the landing page, a star map you can pan, zoom and rearrange:
 *   app = circle (border = health) with one dot per pod (coloured by health), name and version under it,
 *   arrow = app A is configured (env vars / ConfigMaps, see ConnectionService) to reach app B.
 * The app most others depend on sits in the centre; rings around it hold apps 1, 2, … links away, and apps with no
 * link to it share the outer ring. Neighbouring apps of one namespace share a band along their ring with its name.
 * Helpers sit on their app's rim as small moons instead of being apps of their own: a native sidecar (solid, same pod)
 * or a companion workload such as <app>-pgaas-agent (ring on a tether, own pod). Their links start at the moon and are
 * drawn faint until the app is in focus. Dragged apps stay where they are dropped; apps outside the current filter
 * that a visible app connects to are drawn faded. Clicking shows details bottom right.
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
interface View {
  tx: number
  ty: number
  k: number
}
interface Off {
  dx: number
  dy: number
}
interface Snap {
  view: View
  /** Apps the user dragged: their offset from the star layout. */
  moved: Map<string, Off>
}

type Selection = { kind: 'ns'; ns: string } | { kind: 'app'; key: string } | { kind: 'pod'; key: string; pod: string } | null
type Drag = {
  kind: 'pan' | 'app' | 'ns'
  /** The app's key for 'app', the namespace for 'ns'. */
  id: string
  pod?: string
  sx: number
  sy: number
  ox: number
  oy: number
  moved: boolean
}

const SEVERITY: Record<Health, number> = { bad: 3, warn: 2, ok: 1, idle: 0 }
const keyOf = (ns: string, app: string) => `${ns}/${app}`
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
const worst = (list: Health[]) => list.reduce<Health>((h, x) => (SEVERITY[x] > SEVERITY[h] ? x : h), 'idle')
const short = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s)

export default function AppGraph(props: Props) {
  const { pods, scaledDown, allPods, connections, loading, error, namespaces, selected, onSelect, onPickNs, search, onSearch, compact, canAct, notify, onChanged } = props
  const nsKey = namespaces.join(',')

  const model = useMemo(() => buildModel(pods, scaledDown, allPods, connections ?? []), [pods, scaledDown, allPods, connections])
  const lay = useMemo(() => layout(model), [model])
  const stars = useMemo(() => starField(), [])

  const wrap = useRef<HTMLDivElement>(null)
  const svg = useRef<SVGSVGElement>(null)
  const view = useRef<View>({ tx: 0, ty: 0, k: 1 })
  const size = useRef({ w: 0, h: 0 })
  /** Apps the user dragged: their offset from the star layout. */
  const moved = useRef(new Map<string, Off>())
  const drag = useRef<Drag | null>(null)
  const fitKey = useRef<string | null>(null)

  const [snap, setSnap] = useState<Snap>(() => ({ view: { tx: 0, ty: 0, k: 1 }, moved: new Map() }))
  const [hover, setHover] = useState<string | null>(null)
  const [sel, setSel] = useState<Selection>(null)
  /** Copies the view and the drag offsets into state, for rendering. */
  const rerender = useCallback(() => setSnap({ view: { ...view.current }, moved: new Map(moved.current) }), [])
  const at = useMemo(() => withOffsets(lay, snap.moved), [lay, snap.moved])

  const fit = useCallback(() => {
    const { w, h } = size.current
    const pts = [...withOffsets(lay, moved.current).values()]
    if (!w || !h || pts.length === 0) return false
    const outer = (lay.orbits[lay.orbits.length - 1] ?? 0) + 90
    const minX = Math.min(-outer, ...pts.map((p) => p.x - 80))
    const maxX = Math.max(outer, ...pts.map((p) => p.x + 80))
    const minY = Math.min(-outer, ...pts.map((p) => p.y - 60))
    const maxY = Math.max(outer, ...pts.map((p) => p.y + 70))
    const k = clamp(Math.min(w / (maxX - minX), (h - 30) / (maxY - minY)), 0.2, 1.4)
    view.current = { k, tx: w / 2 - ((minX + maxX) / 2) * k, ty: (h + 26) / 2 - ((minY + maxY) / 2) * k }
    return true
  }, [lay])

  // A new filter, or a new shape (another centre or ring count, e.g. once connections load), gets a fresh, fitted
  // layout; data refreshes that keep the shape keep the view where it is.
  const shape = `${lay.hub}|${lay.orbits.length}`
  useLayoutEffect(() => {
    const key = `${nsKey}|${search}|${shape}`
    if (fitKey.current !== key) {
      moved.current.clear()
      if (fit()) fitKey.current = key
      rerender()
    }
  }, [nsKey, search, shape, fit, rerender])

  useEffect(() => {
    const el = wrap.current
    if (!el) return
    const ro = new ResizeObserver(([e]) => {
      size.current = { w: e.contentRect.width, h: e.contentRect.height }
      if (fitKey.current === null && fit()) fitKey.current = `${nsKey}|${search}|${shape}`
      rerender()
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [fit, rerender, nsKey, search, shape])

  const zoomAt = useCallback(
    (mx: number, my: number, factor: number) => {
      const v = view.current
      const k = clamp(v.k * factor, 0.2, 4)
      view.current = { k, tx: mx - (mx - v.tx) * (k / v.k), ty: my - (my - v.ty) * (k / v.k) }
      rerender()
    },
    [rerender],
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
    const o = kind === 'pan' ? { x: view.current.tx, y: view.current.ty } : { x: moved.current.get(id)?.dx ?? 0, y: moved.current.get(id)?.dy ?? 0 }
    drag.current = { kind, id, pod, sx: e.clientX, sy: e.clientY, ox: o.x, oy: o.y, moved: false }
  }

  const onMove = (e: ReactPointerEvent) => {
    const d = drag.current
    if (!d || d.kind === 'ns') return
    const dx = e.clientX - d.sx
    const dy = e.clientY - d.sy
    if (!d.moved && Math.hypot(dx, dy) < 4) return
    d.moved = true
    if (d.kind === 'pan') view.current = { ...view.current, tx: d.ox + dx, ty: d.oy + dy }
    else moved.current.set(d.id, { dx: d.ox + dx / view.current.k, dy: d.oy + dy / view.current.k })
    rerender()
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
    moved.current.clear()
    setSel(null)
    fit()
    rerender()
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

  const v = snap.view
  const visibleNs = [...model.nss.values()].filter((n) => !n.ghost)
  const visibleApps = [...model.apps.values()].filter((a) => !a.ghost).length
  const hubApp = lay.hub ? model.apps.get(lay.hub) : undefined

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
            <marker id="sp-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
              <path d="M0,1 L9,5 L0,9 z" className="sp-arrow" />
            </marker>
            <radialGradient id="st-hub-glow">
              <stop offset="0%" stopColor="rgba(196, 181, 253, .28)" />
              <stop offset="100%" stopColor="rgba(196, 181, 253, 0)" />
            </radialGradient>
          </defs>

          {stars.map((_, i) => (
            <rect key={i} width="100%" height="100%" fill={`url(#stars-${i})`} pointerEvents="none" />
          ))}

          <g transform={`translate(${v.tx},${v.ty}) scale(${v.k})`} className={related ? 'sp-focus' : ''}>
            {hubApp && <circle className="st-hub-glow" r={appR(hubApp) * 3.2} fill="url(#st-hub-glow)" />}
            {lay.orbits.map((r) => (
              <circle key={r} className="st-orbit" r={r} />
            ))}
            {lay.arcs.map((a, i) => {
              const isSel = sel?.kind === 'ns' && sel.ns === a.ns
              return (
                <g
                  key={`${a.ns}-${i}`}
                  className={`st-ns ${a.health} ${a.ghost ? 'ghost' : ''} ${isSel ? 'sel' : ''} ${namespaces.includes(a.ns) ? 'filtered' : ''}`}
                  onPointerDown={(e) => startDrag(e, 'ns', a.ns)}
                >
                  <path className="st-arc" d={a.d} strokeWidth={a.width} />
                  {a.label && (
                    <text className="st-ns-label" x={a.label.x} y={a.label.y} textAnchor="middle">
                      {a.ns}
                    </text>
                  )}
                  <title>{a.ns}</title>
                </g>
              )
            })}

            {model.edges.map((e) => {
              const a = at.get(e.from.key)
              const b = at.get(e.to.key)
              if (!a || !b) return null
              const m = e.helper ? moonPos(e.from, e.helper) : null
              const d = m ? curve(a.x + m.x, a.y + m.y, MOON_R, b.x, b.y, appR(e.to)) : curve(a.x, a.y, appR(e.from), b.x, b.y, appR(e.to))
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
              const p = at.get(a.key)
              if (!p) return null
              const r = appR(a)
              const isSel = sel?.kind === 'app' && sel.key === a.key
              const isHub = a.key === lay.hub
              return (
                <g
                  key={a.key}
                  className={`st-app ${a.health} ${isHub ? 'hub' : ''} ${a.ghost ? 'ghost' : ''} ${a.pods.length === 0 ? 'scaled-zero' : ''} ${isSel ? 'sel' : ''} ${related && !related.nodes.has(a.key) ? 'dim' : ''}`}
                  transform={`translate(${p.x},${p.y})`}
                  onPointerDown={(e) => startDrag(e, 'app', a.key)}
                  onPointerEnter={() => setHover(a.key)}
                  onPointerLeave={() => setHover(null)}
                  onDoubleClick={() => openApp(a)}
                >
                  <title>{`${a.app}${a.version ? ` ${a.version}` : ''} · ${a.ns} · ${a.pods.length} pod${a.pods.length === 1 ? '' : 's'} · ${a.health}`}</title>
                  <circle className="st-app-body" r={r} />
                  {a.pods.map((pod, i) => {
                    const q = podPos(i, a.pods.length, r)
                    const isPodSel = (sel?.kind === 'pod' && sel.pod === pod.name && sel.key === a.key) || (selected?.ns === pod.namespace && selected.name === pod.name)
                    return (
                      <circle
                        key={pod.name}
                        className={`st-pod ${podHealth(pod)} ${isPodSel ? 'sel' : ''}`}
                        cx={q.x}
                        cy={q.y}
                        r={POD_R}
                        onPointerDown={(e) => startDrag(e, 'app', a.key, pod.name)}
                      >
                        <title>{`${pod.name} · ${pod.status} · ${pod.readyContainers}/${pod.totalContainers} ready`}</title>
                      </circle>
                    )
                  })}
                  {a.pods.length === 0 && (
                    <text className="st-zero" y={4} textAnchor="middle">
                      0
                    </text>
                  )}
                  {a.helpers.map((h) => {
                    const m = moonPos(a, h)
                    return (
                      <g key={h.name} className={`st-moon ${h.kind} ${h.health}`}>
                        {h.kind === 'pod' && <line className="st-tether" x1={(m.x * r) / m.d} y1={(m.y * r) / m.d} x2={m.x} y2={m.y} />}
                        <circle cx={m.x} cy={m.y} r={MOON_R} />
                        <title>{`${h.name} · ${h.kind === 'sidecar' ? 'sidecar in the same pod' : `own pod${h.pods.length === 1 ? '' : 's'} (${h.pods.length})`} · ${h.health}`}</title>
                      </g>
                    )
                  })}
                  <text className="st-name" y={r + 14} textAnchor="middle">
                    {short(a.app, NAME_CHARS)}
                  </text>
                  <text className={`st-version ${a.mixed ? 'mixed' : ''}`} y={r + 26} textAnchor="middle">
                    {short(a.version || '—', VERSION_CHARS)}
                  </text>
                  {isHub && (
                    <text className="st-ns-tag" y={r + 38} textAnchor="middle">
                      {a.ns}
                    </text>
                  )}
                </g>
              )
            })}
          </g>
        </svg>

        <div className="space-controls">
          <button onClick={() => zoomAt(size.current.w / 2, size.current.h / 2, 1.25)} title="Zoom in">
            +
          </button>
          <button onClick={() => zoomAt(size.current.w / 2, size.current.h / 2, 0.8)} title="Zoom out">
            −
          </button>
          <button onClick={() => (fit(), rerender())} title="Fit everything">
            ⤢
          </button>
          <button onClick={resetLayout} title="Reset the layout (undo dragging)">
            ↺
          </button>
          <span className="space-zoom">{Math.round(v.k * 100)}%</span>
        </div>
        <div className="space-legend">
          <span title="The app the most other apps connect to; rings around it are 1, 2, … links away, the outer ring has no link to it">
            <i className="lg-hub" /> centre: most used
          </span>
          <span title="Apps of one namespace that sit side by side on a ring share a segment of it, with its name">
            <i className="lg-ns" /> namespace
          </span>
          <span title="Border colour: the app's health">
            <i className="lg-app" /> app
          </span>
          <span title="One dot per pod, coloured by its health">
            <i className="lg-pod" /> pod
          </span>
          <span title="A container in the app's own pod (restartPolicy: Always)">
            <i className="lg-moon" /> sidecar
          </span>
          <span title="A companion workload in its own pod, e.g. <app>-pgaas-agent">
            <i className="lg-moon pod" /> helper pod
          </span>
          <span title="Read from env vars and ConfigMaps (Secrets are not read). Not live traffic.">
            <i className="lg-edge" /> connection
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

/* ---------------------------------------------------------------- model */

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
      version: '',
      mixed: false,
      scaled: [],
      helpers: [],
    })
    const a = apps.get(key)!
    const vs = versionsOf(list)
    a.version = vs.map((v) => v.version).join(' / ')
    a.mixed = vs.length > 1
  }
  for (const [k, list] of visible) add(k, list, false)
  // Apps at 0 replicas: an empty dashed circle (or the scaled-down workload noted on an app that still has pods).
  for (const w of scaledDown) {
    const k = keyOf(w.namespace, w.app)
    if (fold.has(k)) continue
    if (!apps.has(k)) {
      add(k, [], false, w.namespace, w.app)
      const a = apps.get(k)!
      a.version = w.version ?? ''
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

  const nss = new Map<string, NsM>()
  for (const a of [...apps.values()].sort((x, y) => x.ns.localeCompare(y.ns) || x.app.localeCompare(y.app))) {
    const n = nss.get(a.ns)
    if (n) n.apps.push(a)
    else nss.set(a.ns, { ns: a.ns, apps: [a], ghost: true, health: 'idle' })
  }
  for (const n of nss.values()) {
    n.ghost = n.apps.every((a) => a.ghost)
    n.health = worst(n.apps.map((a) => a.health))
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

/** Two tiling star layers (seeded, so they never jump); the far one moves less when panning. */
/* ---------------------------------------------------------------- star layout */

const GOLDEN = Math.PI * (3 - Math.sqrt(5))
const POD_R = 3.6
const MOON_R = 4.6
const RING_GAP = 105
const NAME_CHARS = 22
const VERSION_CHARS = 24

interface Pt {
  x: number
  y: number
}
/** A namespace's run of apps on one ring, drawn as a faint band along it. */
interface Arc {
  ns: string
  d: string
  width: number
  /** Where its name goes; none when the whole ring is one namespace (its apps' details say which). */
  label: Pt | null
  ghost: boolean
  health: Health
}
interface Layout {
  apps: Map<string, Pt>
  /** Radius of each ring, inner first. */
  orbits: number[]
  arcs: Arc[]
  hub: string | null
}

/** Circle size: grows with the pod count. */
const appR = (a: AppM) => 14 + 4.5 * Math.sqrt(Math.max(1, a.pods.length))

/** Half the room an app needs along its ring: its circle, helpers, or its name and version, whichever is widest. */
function room(a: AppM) {
  const label = Math.max(Math.min(a.app.length, NAME_CHARS) * 6.6, Math.min(a.version.length, VERSION_CHARS) * 5.8) / 2
  return Math.max(appR(a) + (a.helpers.length ? 16 : 6), label + 8)
}

/**
 * The app most others depend on (most distinct apps linking to it) sits in the centre. Apps one link away sit on the
 * first ring, two links away on the second, and so on; apps with no link to it share the outer ring. On each ring apps
 * are ordered by the angle of their neighbours further in (so links stay short), then by namespace and name, and a
 * namespace's apps that end up side by side get a band along the ring with its name.
 */
function layout(m: Model): Layout {
  const apps = [...m.apps.values()]
  const pos = new Map<string, Pt>()
  const angle = new Map<string, number>()
  if (apps.length === 0) return { apps: pos, orbits: [], arcs: [], hub: null }

  const incoming = new Map<string, Set<string>>()
  const near = new Map<string, Set<string>>()
  const link = (a: string, b: string) => {
    if (!near.has(a)) near.set(a, new Set())
    near.get(a)!.add(b)
  }
  for (const e of m.edges) {
    if (!incoming.has(e.to.key)) incoming.set(e.to.key, new Set())
    incoming.get(e.to.key)!.add(e.from.key)
    link(e.from.key, e.to.key)
    link(e.to.key, e.from.key)
  }
  const score = (a: AppM) => (a.ghost ? -1 : (incoming.get(a.key)?.size ?? 0) * 100 + (near.get(a.key)?.size ?? 0) * 10 + a.pods.length)
  const hub = [...apps].sort((a, b) => score(b) - score(a) || a.key.localeCompare(b.key))[0]

  // Rings by link distance from the hub; everything unreached shares the outer ring.
  const dist = new Map([[hub.key, 0]])
  const queue = [hub.key]
  while (queue.length) {
    const k = queue.shift()!
    for (const n of near.get(k) ?? []) {
      if (dist.has(n)) continue
      dist.set(n, dist.get(k)! + 1)
      queue.push(n)
    }
  }
  const deepest = Math.max(0, ...dist.values())
  const rings: AppM[][] = []
  for (const a of apps) {
    if (a.key === hub.key) continue
    const d = dist.get(a.key) ?? deepest + 1
    ;(rings[d - 1] ??= []).push(a)
  }

  pos.set(hub.key, { x: 0, y: 0 })
  angle.set(hub.key, -Math.PI / 2)
  const orbits: number[] = []
  const arcs: Arc[] = []
  let radius = appR(hub) + 20
  for (const ring of rings) {
    if (!ring?.length) continue
    // Where each app would like to be: the mean angle of its already placed neighbours.
    const want = new Map<string, number>()
    for (const a of ring) {
      let sx = 0
      let sy = 0
      for (const n of near.get(a.key) ?? []) {
        const t = angle.get(n)
        if (t === undefined || n === hub.key) continue
        sx += Math.cos(t)
        sy += Math.sin(t)
      }
      if (sx || sy) want.set(a.key, Math.atan2(sy, sx))
    }
    const norm = (t: number) => ((t % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)
    ring.sort((a, b) => {
      const wa = want.get(a.key)
      const wb = want.get(b.key)
      if (wa !== undefined && wb !== undefined && Math.abs(wa - wb) > 0.05) return norm(wa) - norm(wb)
      return a.ns.localeCompare(b.ns) || a.app.localeCompare(b.app)
    })
    const rooms = ring.map((a) => 2 * room(a) + 14)
    const need = rooms.reduce((s, r) => s + r, 0)
    const maxR = Math.max(...ring.map(appR))
    radius = Math.max(radius + RING_GAP, need / (2 * Math.PI), ring.length === 1 ? 0 : 140)
    orbits.push(radius)
    // Spread by room; then turn the whole ring so apps sit as close as they can to where they'd like to be.
    const base: number[] = []
    let acc = 0
    for (const r of rooms) {
      base.push(((acc + r / 2) / need) * 2 * Math.PI)
      acc += r
    }
    let sx = 0
    let sy = 0
    ring.forEach((a, i) => {
      const w = want.get(a.key)
      if (w === undefined) return
      sx += Math.cos(w - base[i])
      sy += Math.sin(w - base[i])
    })
    const turn = sx || sy ? Math.atan2(sy, sx) : -Math.PI / 2
    ring.forEach((a, i) => {
      const t = base[i] + turn
      angle.set(a.key, t)
      pos.set(a.key, { x: Math.cos(t) * radius, y: Math.sin(t) * radius })
    })

    // Namespace bands: runs of neighbouring apps from the same namespace.
    const runs: { ns: string; from: number; to: number }[] = []
    ring.forEach((a, i) => {
      const last = runs[runs.length - 1]
      if (last && last.ns === a.ns) last.to = i
      else runs.push({ ns: a.ns, from: i, to: i })
    })
    if (runs.length > 1 && runs[0].ns === runs[runs.length - 1].ns) {
      const tail = runs.pop()!
      runs[0].from = tail.from - ring.length
    }
    const at = (i: number) => angle.get(ring[(i + ring.length) % ring.length].key)! + (i < 0 ? -2 * Math.PI : 0)
    const half = (i: number) => ((rooms[(i + ring.length) % ring.length] / 2 - 10) / need) * 2 * Math.PI
    const width = 2.5
    for (const r of runs) {
      const ns = m.nss.get(r.ns)
      const full = runs.length === 1
      const t0 = full ? 0 : at(r.from) - half(r.from)
      const t1 = full ? 2 * Math.PI - 0.0001 : at(r.to) + half(r.to)
      const p = (t: number) => `${(Math.cos(t) * radius).toFixed(1)},${(Math.sin(t) * radius).toFixed(1)}`
      const mid = full ? -Math.PI / 2 : (t0 + t1) / 2
      arcs.push({
        ns: r.ns,
        d: `M${p(t0)} A${radius},${radius} 0 ${t1 - t0 > Math.PI ? 1 : 0} 1 ${p(t1)}`,
        width,
        label: full ? null : { x: Math.cos(mid) * (radius + maxR + 44), y: Math.sin(mid) * (radius + maxR + 44) + 4 },
        ghost: ns?.ghost ?? false,
        health: ns?.health ?? 'idle',
      })
    }
    radius += maxR
  }
  return { apps: pos, orbits, arcs, hub: hub.key }
}

/** The layout with dragged apps moved by their offsets. */
function withOffsets(l: Layout, moved: Map<string, Off>): Map<string, Pt> {
  if (moved.size === 0) return l.apps
  return new Map([...l.apps].map(([k, p]) => {
    const o = moved.get(k)
    return [k, o ? { x: p.x + o.dx, y: p.y + o.dy } : p]
  }))
}

/** A pod's dot inside its app circle: one in the middle, more on a sunflower spiral. */
function podPos(i: number, n: number, r: number) {
  if (n === 1) return { x: 0, y: 0 }
  const d = (r - POD_R - 4) * Math.sqrt((i + 0.5) / n)
  return { x: Math.cos(i * GOLDEN) * d, y: Math.sin(i * GOLDEN) * d }
}

/** Where a helper's moon sits, relative to its app's centre: on the rim from the top right, clockwise. */
function moonPos(a: AppM, h: Helper) {
  const i = a.helpers.indexOf(h)
  const t = -Math.PI / 4 + i * 0.6
  const d = appR(a) + (h.kind === 'sidecar' ? 0 : 9)
  return { x: Math.cos(t) * d, y: Math.sin(t) * d, d }
}

/** A gently bent link from circle edge to circle edge. */
function curve(ax: number, ay: number, ar: number, bx: number, by: number, br: number) {
  const dx = bx - ax
  const dy = by - ay
  const len = Math.hypot(dx, dy) || 1
  const ux = dx / len
  const uy = dy / len
  const sx = ax + ux * (ar + 2)
  const sy = ay + uy * (ar + 2)
  const tx = bx - ux * (br + 5)
  const ty = by - uy * (br + 5)
  const bend = Math.min(40, len * 0.12)
  return `M${sx},${sy} Q${(sx + tx) / 2 - uy * bend},${(sy + ty) / 2 + ux * bend} ${tx},${ty}`
}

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
