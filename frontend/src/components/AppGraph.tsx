import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'
import { age, podHealth, type Connection, type Health, type PodSummary, type ScaledDown } from '../api'
import { versionsOf } from '../format'
import { PodActions, ScaleUp, type Notify } from './Actions'

/*
 * Graph view of the landing page, a map you can pan, zoom and rearrange:
 *   namespace = big box, app = box inside it with its name and version (border = health),
 *   pod = small square inside its app (coloured by health),
 *   arrow = app A is configured (env vars / ConfigMaps, see ConnectionService) to reach app B.
 * Helpers are chips inside their app's box instead of apps of their own: a native sidecar (solid border, same pod) or
 * a companion workload such as <app>-pgaas-agent (dashed border, its own pod). Their links leave from the chip and
 * are drawn faint until the app is in focus, so the real app-to-app links stand out.
 * Apps sit in a grid per namespace and namespaces are packed in rows; dragging a namespace (or an app in it) moves
 * the namespace. Apps outside the current filter that a visible app connects to are drawn faded. Clicking shows
 * details bottom right.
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
  /** Namespaces the user dragged: their offset from the packed layout. */
  moved: Map<string, Off>
}

type Selection = { kind: 'ns'; ns: string } | { kind: 'app'; key: string } | { kind: 'pod'; key: string; pod: string } | null
type Drag = {
  kind: 'pan' | 'ns'
  id: string
  app?: string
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
  const stars = useMemo(() => starField(), [])

  const wrap = useRef<HTMLDivElement>(null)
  const svg = useRef<SVGSVGElement>(null)
  const view = useRef<View>({ tx: 0, ty: 0, k: 1 })
  const size = useRef({ w: 0, h: 0 })
  /** Namespaces the user dragged: their offset from the packed layout. */
  const moved = useRef(new Map<string, { dx: number; dy: number }>())
  const drag = useRef<Drag | null>(null)
  const fitKey = useRef<string | null>(null)

  const [aspect, setAspect] = useState(1.8)
  const [snap, setSnap] = useState<Snap>(() => ({ view: { tx: 0, ty: 0, k: 1 }, moved: new Map() }))
  const [hover, setHover] = useState<string | null>(null)
  const [sel, setSel] = useState<Selection>(null)
  /** Copies the view and the drag offsets into state, for rendering. */
  const rerender = useCallback(() => setSnap({ view: { ...view.current }, moved: new Map(moved.current) }), [])

  const base = useMemo(() => layout(model, aspect), [model, aspect])
  const lay = useMemo(() => withOffsets(base, snap.moved), [base, snap.moved])

  const fit = useCallback(() => {
    const { w, h } = size.current
    const l = withOffsets(layout(model, aspect), moved.current)
    const boxes = [...l.ns.values()]
    if (!w || !h || boxes.length === 0) return false
    const minX = Math.min(...boxes.map((b) => b.x))
    const maxX = Math.max(...boxes.map((b) => b.x + b.w))
    const minY = Math.min(...boxes.map((b) => b.y))
    const maxY = Math.max(...boxes.map((b) => b.y + b.h))
    const k = clamp(Math.min(w / (maxX - minX + 60), (h - 30) / (maxY - minY + 60)), 0.2, 1.4)
    view.current = { k, tx: w / 2 - ((minX + maxX) / 2) * k, ty: (h + 26) / 2 - ((minY + maxY) / 2) * k }
    return true
  }, [model, aspect])

  // A new filter gets a fresh, fitted layout; data refreshes keep the view where it is.
  useLayoutEffect(() => {
    const key = `${nsKey}|${search}`
    if (fitKey.current !== key) {
      moved.current.clear()
      if (fit()) fitKey.current = key
      rerender()
    }
  }, [nsKey, search, fit, rerender])

  useEffect(() => {
    const el = wrap.current
    if (!el) return
    const ro = new ResizeObserver(([e]) => {
      size.current = { w: e.contentRect.width, h: e.contentRect.height }
      if (e.contentRect.height > 0) setAspect(clamp(e.contentRect.width / e.contentRect.height, 0.8, 3))
      if (fitKey.current === null && fit()) fitKey.current = `${nsKey}|${search}`
      rerender()
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [fit, rerender, nsKey, search])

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

  const startDrag = (e: ReactPointerEvent, kind: Drag['kind'], id: string, app?: string, pod?: string) => {
    e.stopPropagation()
    if (e.button !== 0) return
    svg.current?.setPointerCapture(e.pointerId)
    const o = kind === 'pan' ? { x: view.current.tx, y: view.current.ty } : { x: moved.current.get(id)?.dx ?? 0, y: moved.current.get(id)?.dy ?? 0 }
    drag.current = { kind, id, app, pod, sx: e.clientX, sy: e.clientY, ox: o.x, oy: o.y, moved: false }
  }

  const onMove = (e: ReactPointerEvent) => {
    const d = drag.current
    if (!d) return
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
    else if (d.pod && d.app) setSel({ kind: 'pod', key: d.app, pod: d.pod })
    else if (d.app) setSel({ kind: 'app', key: d.app })
    else setSel({ kind: 'ns', ns: d.id })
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

  const routes = useMemo(() => route(model, lay), [model, lay])
  const v = snap.view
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
            <marker id="sp-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
              <path d="M0,1 L9,5 L0,9 z" className="sp-arrow" />
            </marker>
          </defs>

          {stars.map((_, i) => (
            <rect key={i} width="100%" height="100%" fill={`url(#stars-${i})`} pointerEvents="none" />
          ))}

          <g transform={`translate(${v.tx},${v.ty}) scale(${v.k})`} className={related ? 'sp-focus' : ''}>
            {[...model.nss.values()].map((n) => {
              const b = lay.ns.get(n.ns)
              if (!b) return null
              const isSel = sel?.kind === 'ns' && sel.ns === n.ns
              return (
                <g
                  key={n.ns}
                  className={`gx-ns ${n.health} ${n.ghost ? 'ghost' : ''} ${isSel ? 'sel' : ''} ${namespaces.includes(n.ns) ? 'filtered' : ''}`}
                  transform={`translate(${b.x},${b.y})`}
                  onPointerDown={(e) => startDrag(e, 'ns', n.ns)}
                >
                  <rect className="gx-ns-box" width={b.w} height={b.h} rx={12} />
                  <circle className={`gx-ns-dot ${n.health}`} cx={16} cy={NS_HEAD / 2 + 1} r={4} />
                  <text className="gx-ns-label" x={27} y={NS_HEAD / 2 + 5}>
                    {n.ns}
                  </text>
                  <text className="gx-ns-count" x={b.w - 14} y={NS_HEAD / 2 + 5} textAnchor="end">
                    {n.apps.filter((a) => !a.ghost).length} app{n.apps.length === 1 ? '' : 's'}
                  </text>
                </g>
              )
            })}

            {routes.map((r) => (
              <path
                key={r.edge.key}
                d={r.d}
                className={`sp-edge ${r.edge.helper ? 'helper' : ''} ${related?.edges.has(r.edge.key) ? 'hot' : related ? 'dim' : ''}`}
                markerEnd="url(#sp-arrow)"
              >
                <title>{`${r.edge.helper ? `${r.edge.from.app} · ${r.edge.helper.name} (${r.edge.helper.kind === 'sidecar' ? 'sidecar' : 'own pod'})` : r.edge.from.app} → ${r.edge.to.app}\nfound in: ${r.edge.c.via.join(', ')}`}</title>
              </path>
            ))}

            {[...model.apps.values()].map((a) => {
              const b = lay.apps.get(a.key)
              if (!b) return null
              const isSel = sel?.kind === 'app' && sel.key === a.key
              return (
                <g
                  key={a.key}
                  className={`gx-app ${a.health} ${a.ghost ? 'ghost' : ''} ${a.pods.length === 0 ? 'scaled-zero' : ''} ${isSel ? 'sel' : ''} ${related && !related.nodes.has(a.key) ? 'dim' : ''}`}
                  transform={`translate(${b.x},${b.y})`}
                  onPointerDown={(e) => startDrag(e, 'ns', a.ns, a.key)}
                  onPointerEnter={() => setHover(a.key)}
                  onPointerLeave={() => setHover(null)}
                  onDoubleClick={() => openApp(a)}
                >
                  <title>{`${a.app}${a.version ? ` ${a.version}` : ''} · ${a.pods.length} pod${a.pods.length === 1 ? '' : 's'} · ${a.health}`}</title>
                  <rect className="gx-app-box" width={b.w} height={b.h} rx={8} />
                  <text className="gx-app-name" x={APP_PAD} y={APP_PAD + 11}>
                    {short(a.app, NAME_CHARS)}
                  </text>
                  <text className={`gx-app-version ${a.mixed ? 'mixed' : ''}`} x={APP_PAD} y={APP_PAD + 26}>
                    {a.pods.length === 0 ? short(`${a.version ? `${a.version} · ` : ''}scaled to 0`, VERSION_CHARS) : short(a.version || '—', VERSION_CHARS)}
                  </text>
                  {a.pods.map((pod, i) => {
                    const p = podCell(i)
                    const isPodSel = (sel?.kind === 'pod' && sel.pod === pod.name && sel.key === a.key) || (selected?.ns === pod.namespace && selected.name === pod.name)
                    return (
                      <rect
                        key={pod.name}
                        className={`gx-pod ${podHealth(pod)} ${isPodSel ? 'sel' : ''}`}
                        x={p.x}
                        y={p.y}
                        width={POD_S}
                        height={POD_S}
                        rx={2}
                        onPointerDown={(e) => startDrag(e, 'ns', a.ns, a.key, pod.name)}
                      >
                        <title>{`${pod.name} · ${pod.status} · ${pod.readyContainers}/${pod.totalContainers} ready`}</title>
                      </rect>
                    )
                  })}
                  {a.helpers.map((h, i) => {
                    const c = chipRect(a, i)
                    return (
                      <g key={h.name} className={`gx-chip ${h.kind} ${h.health}`} transform={`translate(${c.x},${c.y})`}>
                        <rect width={c.w} height={c.h} rx={4} />
                        <text x={6} y={c.h - 4.5}>
                          {short(`${h.kind === 'sidecar' ? '◆' : '◇'} ${h.name}`, CHIP_CHARS)}
                        </text>
                        <title>{`${h.name} · ${h.kind === 'sidecar' ? 'sidecar in the same pod' : `own pod${h.pods.length === 1 ? '' : 's'} (${h.pods.length})`} · ${h.health}`}</title>
                      </g>
                    )
                  })}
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
          <span>
            <i className="lg-ns" /> namespace
          </span>
          <span title="Border colour: the app's health">
            <i className="lg-app" /> app
          </span>
          <span title="One square per pod, coloured by its health">
            <i className="lg-pod" /> pod
          </span>
          <span title="A container in the app's own pod (restartPolicy: Always)">
            <i className="lg-chip" /> sidecar
          </span>
          <span title="A companion workload in its own pod, e.g. <app>-pgaas-agent">
            <i className="lg-chip pod" /> helper pod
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
  // Apps at 0 replicas: an empty dashed box (or the scaled-down workload noted on an app that still has pods).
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
/* ---------------------------------------------------------------- box layout and link routing */

const APP_W = 176
const APP_PAD = 10
const POD_S = 8
const POD_STEP = 12
const PODS_PER_ROW = Math.floor((APP_W - 2 * APP_PAD + POD_STEP - POD_S) / POD_STEP)
const PODS_TOP = APP_PAD + 34
const CHIP_H = 16
const CHIP_STEP = 20
const NAME_CHARS = 21
const VERSION_CHARS = 26
const CHIP_CHARS = 26
const NS_HEAD = 30
const NS_PAD = 16
const NS_GAP = 56
const APP_GAP_X = 28
const APP_GAP_Y = 22

interface Box {
  x: number
  y: number
  w: number
  h: number
}
interface Layout {
  ns: Map<string, Box>
  apps: Map<string, Box>
}

const podRows = (a: AppM) => Math.ceil(a.pods.length / PODS_PER_ROW)

/** A pod's square inside its app box: rows under the name and version. */
function podCell(i: number) {
  return { x: APP_PAD + (i % PODS_PER_ROW) * POD_STEP, y: PODS_TOP + Math.floor(i / PODS_PER_ROW) * POD_STEP }
}

/** A helper's chip inside its app box, under the pods. */
function chipRect(a: AppM, i: number): Box {
  return { x: APP_PAD - 3, y: PODS_TOP + podRows(a) * POD_STEP + 2 + i * CHIP_STEP, w: APP_W - 2 * APP_PAD + 6, h: CHIP_H }
}

function appHeight(a: AppM) {
  const pods = podRows(a) * POD_STEP
  const chips = a.helpers.length * CHIP_STEP
  return PODS_TOP + pods + (chips ? chips + 2 : 0) + APP_PAD - (pods || chips ? 4 : 10)
}

/**
 * Apps sit in a grid inside their namespace box (by name, faded ones last); namespace boxes are packed in centred rows,
 * tallest first, about as wide as the view's shape asks. The same data always gives the same picture.
 */
function layout(m: Model, aspect: number): Layout {
  const apps = new Map<string, Box>()
  const blocks: { ns: string; ghost: boolean; w: number; h: number; place: { key: string; x: number; y: number; h: number }[] }[] = []
  for (const n of m.nss.values()) {
    const list = [...n.apps].sort((a, b) => Number(a.ghost) - Number(b.ghost) || a.app.localeCompare(b.app))
    const cols = Math.max(1, Math.min(list.length, Math.ceil(Math.sqrt(list.length * 1.6))))
    const place: { key: string; x: number; y: number; h: number }[] = []
    let y = NS_HEAD + 4
    let w = 0
    for (let r = 0; r * cols < list.length; r++) {
      const row = list.slice(r * cols, r * cols + cols)
      const hs = row.map(appHeight)
      row.forEach((a, c) => place.push({ key: a.key, x: NS_PAD + c * (APP_W + APP_GAP_X), y, h: hs[c] }))
      w = Math.max(w, row.length * APP_W + (row.length - 1) * APP_GAP_X)
      y += Math.max(...hs) + APP_GAP_Y
    }
    // At least as wide as the namespace's name plus its app count.
    blocks.push({ ns: n.ns, ghost: n.ghost, w: Math.max(w + 2 * NS_PAD, n.ns.length * 8 + 110), h: y - APP_GAP_Y + NS_PAD, place })
  }
  const ns = new Map<string, Box>()
  if (blocks.length === 0) return { ns, apps }

  blocks.sort((a, b) => Number(a.ghost) - Number(b.ghost) || b.h - a.h || a.ns.localeCompare(b.ns))
  const area = blocks.reduce((s, b) => s + (b.w + NS_GAP) * (b.h + NS_GAP), 0)
  const maxW = Math.max(...blocks.map((b) => b.w), Math.sqrt(area * aspect))
  const rows: { items: typeof blocks; w: number; h: number }[] = []
  for (const b of blocks) {
    const row = rows[rows.length - 1]
    if (row && row.w + NS_GAP + b.w <= maxW) {
      row.items.push(b)
      row.w += NS_GAP + b.w
      row.h = Math.max(row.h, b.h)
    } else rows.push({ items: [b], w: b.w, h: b.h })
  }
  const widest = Math.max(...rows.map((r) => r.w))
  let y = 0
  for (const row of rows) {
    let x = (widest - row.w) / 2
    for (const b of row.items) {
      ns.set(b.ns, { x, y, w: b.w, h: b.h })
      for (const p of b.place) apps.set(p.key, { x: x + p.x, y: y + p.y, w: APP_W, h: p.h })
      x += b.w + NS_GAP
    }
    y += row.h + NS_GAP
  }
  return { ns, apps }
}

/** The layout with dragged namespaces (and their apps) moved by their offsets. */
function withOffsets(l: Layout, moved: Map<string, Off>): Layout {
  if (moved.size === 0) return l
  const shift = (b: Box, o: Off | undefined) => (o ? { ...b, x: b.x + o.dx, y: b.y + o.dy } : b)
  return {
    ns: new Map([...l.ns].map(([k, b]) => [k, shift(b, moved.get(k))])),
    apps: new Map([...l.apps].map(([k, b]) => [k, shift(b, moved.get(k.slice(0, k.indexOf('/'))))])),
  }
}

/**
 * Links run from box edge to box edge: out of the side facing the other box (a helper's link out of its chip's side),
 * as a smooth curve. Where on the side depends on the direction, so links to different places don't stack.
 */
function route(m: Model, l: Layout) {
  const out: { edge: Edge; d: string }[] = []
  for (const e of m.edges) {
    const a = l.apps.get(e.from.key)
    const b = l.apps.get(e.to.key)
    if (!a || !b) continue
    const i = e.helper ? e.from.helpers.indexOf(e.helper) : -1
    const chip = i >= 0 ? chipRect(e.from, i) : null
    const src = chip ? { x: a.x + chip.x, y: a.y + chip.y, w: chip.w, h: chip.h } : a
    const s = anchor(src, b, chip !== null)
    const t = anchor(b, src, false)
    const k = clamp(Math.hypot(t.x - s.x, t.y - s.y) * 0.4, 24, 110)
    out.push({ edge: e, d: `M${s.x},${s.y} C${s.x + s.nx * k},${s.y + s.ny * k} ${t.x + t.nx * k},${t.y + t.ny * k} ${t.x},${t.y}` })
  }
  return out
}

function anchor(a: Box, b: Box, sideOnly: boolean) {
  const dx = b.x + b.w / 2 - (a.x + a.w / 2)
  const dy = b.y + b.h / 2 - (a.y + a.h / 2)
  if (sideOnly || Math.abs(dx) / (a.w + b.w) > Math.abs(dy) / (a.h + b.h)) {
    const right = dx >= 0
    const y = clamp(a.y + a.h / 2 + dy * 0.2, a.y + Math.min(8, a.h / 2), a.y + a.h - Math.min(8, a.h / 2))
    return { x: right ? a.x + a.w : a.x, y, nx: right ? 1 : -1, ny: 0 }
  }
  const down = dy >= 0
  const x = clamp(a.x + a.w / 2 + dx * 0.2, a.x + 14, a.x + a.w - 14)
  return { x, y: down ? a.y + a.h : a.y, nx: 0, ny: down ? 1 : -1 }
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
