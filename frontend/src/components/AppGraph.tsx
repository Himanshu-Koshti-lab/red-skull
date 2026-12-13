import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'
import { age, podHealth, type Connection, type Health, type PodSummary, type ScaledDown, type Topology, type TopologyNode } from '../api'
import { versionsOf } from '../format'
import { PodActions, ScaleUp, type Notify } from './Actions'

/*
 * Graph view of the landing page: the resources of the selected namespaces and how they hang together, one card
 * per app (TopologyService): Ingress → Service → Pod, Deployment → ReplicaSet → Pod (StatefulSet / DaemonSet → Pod),
 * Pod → ConfigMap / Secret / PVC, and, between cards, an app's workload → the Service it is configured to reach.
 * Companion workloads (<app>-pgaas-agent) share their app's card. Pods are coloured by health; other resources
 * carry a health dot. Clicking a resource lights up its links and ownership chain and shows its details.
 */

interface Props {
  /** Pods after the namespace and search filters. */
  pods: PodSummary[]
  /** Workloads at 0 replicas (same filters): drawn as empty, dashed apps. */
  scaledDown: ScaledDown[]
  /** Every pod, for apps at the other end of a connection. */
  allPods: PodSummary[]
  connections: Connection[] | null
  /** Resources of the selected namespaces and their links (/api/topology). */
  topology: Topology | null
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

type Selection = { kind: 'ns'; ns: string } | { kind: 'app'; key: string } | { kind: 'pod'; key: string; pod: string } | null
type Drag = {
  /** What a press without movement selects (null: the background, which clears the selection). */
  pick: TSel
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
  const { pods, scaledDown, allPods, connections, topology, loading, error, namespaces, onSelect, onPickNs, search, onSearch, compact, canAct, notify, onChanged } = props
  const nsKey = namespaces.join(',')

  // The app model: for the details panel (pods, helpers, connections, Restart / Scale).
  const model = useMemo(() => buildModel(pods, scaledDown, allPods, connections ?? []), [pods, scaledDown, allPods, connections])
  const podIndex = useMemo(() => new Map(allPods.map((p) => [`${p.namespace}/${p.name}`, p])), [allPods])
  const topo = useMemo(() => buildTopo(topology, podIndex, search), [topology, podIndex, search])
  const stars = useMemo(() => starField(), [])

  const wrap = useRef<HTMLDivElement>(null)
  const svg = useRef<SVGSVGElement>(null)
  const view = useRef<View>({ tx: 0, ty: 0, k: 1 })
  const size = useRef({ w: 0, h: 0 })
  const drag = useRef<Drag | null>(null)
  const fitKey = useRef<string | null>(null)

  const [aspect, setAspect] = useState(1.8)
  const [snap, setSnap] = useState<View>({ tx: 0, ty: 0, k: 1 })
  const [hover, setHover] = useState<string | null>(null)
  const [sel, setSel] = useState<TSel>(null)
  /** Apps opened from a circle into their resource card. */
  const [open, setOpen] = useState<Set<string>>(() => new Set())
  /** Where on screen the app being opened or closed was, so it stays put; or 'fit' after Open all / Close all. */
  const anchor = useRef<{ key: string; sx: number; sy: number } | 'fit' | null>(null)
  const rerender = useCallback(() => setSnap({ ...view.current }), [])
  const lay = useMemo(() => layoutTopo(topo, aspect, open), [topo, aspect, open])

  const fit = useCallback(() => {
    const { w, h } = size.current
    const boxes = [...lay.nss.values()]
    if (!w || !h || boxes.length === 0) return false
    const minX = Math.min(...boxes.map((b) => b.x))
    const maxX = Math.max(...boxes.map((b) => b.x + b.w))
    const minY = Math.min(...boxes.map((b) => b.y))
    const maxY = Math.max(...boxes.map((b) => b.y + b.h))
    const k = clamp(Math.min(w / (maxX - minX + 50), (h - 30) / (maxY - minY + 50)), 0.25, 1.3)
    view.current = { k, tx: w / 2 - ((minX + maxX) / 2) * k, ty: (h + 26) / 2 - ((minY + maxY) / 2) * k }
    return true
  }, [lay])

  // A new filter or a new shape (e.g. once the topology loads) gets a fitted view; refreshes keep the view.
  const shape = `${nsKey}|${search}|${topo.cards.size}`
  useLayoutEffect(() => {
    if (fitKey.current !== shape && fit()) {
      fitKey.current = shape
      rerender()
    }
  }, [shape, fit, rerender])

  // After an app opens or closes, keep it where it was on screen (and its top-left corner in view).
  useLayoutEffect(() => {
    const a = anchor.current
    if (!a) return
    anchor.current = null
    if (a === 'fit') {
      if (fit()) rerender()
      return
    }
    const b = lay.cards.get(a.key)
    if (!b) return
    const { k } = view.current
    let tx = a.sx - (b.x + b.w / 2) * k
    let ty = a.sy - (b.y + b.h / 2) * k
    tx += Math.max(0, 16 - (b.x * k + tx))
    ty += Math.max(0, 64 - (b.y * k + ty))
    view.current = { k, tx, ty }
    rerender()
  }, [lay, fit, rerender])

  const setOpenKeep = (key: string, next: Set<string>) => {
    const b = lay.cards.get(key)
    const { k, tx, ty } = view.current
    if (b) anchor.current = { key, sx: (b.x + b.w / 2) * k + tx, sy: (b.y + b.h / 2) * k + ty }
    setOpen(next)
  }
  const toggle = (key: string) => {
    const next = new Set(open)
    const opening = !next.has(key)
    if (opening) next.add(key)
    else next.delete(key)
    setOpenKeep(key, next)
    setSel(opening ? { kind: 'card', key } : null)
  }
  const openAll = (all: boolean) => {
    anchor.current = 'fit'
    setOpen(all ? new Set(topo.cards.keys()) : new Set())
    if (!all) setSel(null)
  }
  /** Select from the details panel: a resource inside a closed app opens it. */
  const select = (s: TSel) => {
    setSel(s)
    const n = s?.kind === 'node' ? topo.nodes.get(s.id) : undefined
    if (n && !open.has(n.card)) setOpenKeep(n.card, new Set(open).add(n.card))
  }

  useEffect(() => {
    const el = wrap.current
    if (!el) return
    const ro = new ResizeObserver(([e]) => {
      size.current = { w: e.contentRect.width, h: e.contentRect.height }
      if (e.contentRect.height > 0) setAspect(clamp(e.contentRect.width / e.contentRect.height, 0.8, 3))
      if (fitKey.current === null && fit()) fitKey.current = shape
      rerender()
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [fit, rerender, shape])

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

  /** Press: on the background it pans; a press that doesn't move is a click and selects what is under it. */
  const press = (e: ReactPointerEvent, pick: TSel) => {
    e.stopPropagation()
    if (e.button !== 0) return
    svg.current?.setPointerCapture(e.pointerId)
    drag.current = { pick, sx: e.clientX, sy: e.clientY, ox: view.current.tx, oy: view.current.ty, moved: false }
  }
  const onMove = (e: ReactPointerEvent) => {
    const d = drag.current
    if (!d) return
    const dx = e.clientX - d.sx
    const dy = e.clientY - d.sy
    if (!d.moved && Math.hypot(dx, dy) < 4) return
    d.moved = true
    view.current = { ...view.current, tx: d.ox + dx, ty: d.oy + dy }
    rerender()
  }
  const onUp = () => {
    const d = drag.current
    drag.current = null
    if (!d || d.moved) return
    if (d.pick?.kind === 'card') toggle(d.pick.key)
    else setSel(d.pick)
  }

  const openPod = (p: PodSummary) => {
    if (namespaces.length && !namespaces.includes(p.namespace)) onPickNs(p.namespace, true)
    onSelect(p)
  }

  // A clicked (or hovered) resource lights up what it is linked to: its neighbours, and for a workload, ReplicaSet or
  // pod the whole ownership chain.
  // A hovered or selected app (circle or card header) lights up its links to other apps.
  const focusId = hover ?? (sel?.kind === 'node' ? sel.id : sel?.kind === 'card' ? `card:${sel.key}` : null)
  const lit = useMemo(
    () => (!focusId ? null : focusId.startsWith('card:') ? cardNeighbourhood(topo, focusId.slice(5)) : neighbourhood(topo, focusId)),
    [topo, focusId],
  )
  const edgeTitle = (e: TEdge) => `${e.from.kind} ${e.from.name} ${EDGE_VERB[e.type] ?? e.type} ${e.to.kind} ${e.to.name}${e.label ? `\n${e.label}` : ''}`

  const drawEdge = (e: TEdge) => {
    const a = lay.nodes.get(e.from.id)
    const b = lay.nodes.get(e.to.id)
    if (!a || !b) return null
    const hot = lit?.edges.has(e.id)
    return (
      <path key={e.id} d={treePath(a, b, e.type)} className={`tp-edge ${e.type} ${hot ? 'hot' : lit ? 'dim' : ''}`}>
        <title>{edgeTitle(e)}</title>
      </path>
    )
  }
  // Links between apps: from the resource when its app is open, else from the app's circle; one line per pair.
  // A resource in an open card is reached over the card's top edge, so the link never runs through its other resources.
  const end = (n: TNode): (End & { k: string }) | null => {
    const p = lay.nodes.get(n.id)
    const b = lay.cards.get(n.card)
    if (p && b) return { x: p.x, y: p.y, r: ICON / 2 + 3, top: b.y, box: b, k: n.id }
    return b && !open.has(n.card) ? { x: b.x + b.w / 2, y: b.y + b.h / 2, r: BUB_R + 10, k: n.card } : null
  }
  const links = new Map<string, { id: string; a: End; b: End; edges: TEdge[]; hot: boolean }>()
  for (const e of topo.edges) {
    if (e.type !== 'connects') continue
    const a = end(e.from)
    const b = end(e.to)
    if (!a || !b || a.k === b.k) continue
    const id = `${a.k}>${b.k}`
    const l = links.get(id) ?? links.set(id, { id, a, b, edges: [], hot: false }).get(id)!
    l.edges.push(e)
    if (lit?.edges.has(e.id)) l.hot = true
  }
  const drawLink = (l: { id: string; a: End; b: End; edges: TEdge[]; hot: boolean }) => (
    <path key={l.id} d={connectPath(l.a, l.b)} className={`tp-edge connects ${l.hot ? 'hot' : lit ? 'dim' : ''}`} markerEnd="url(#sp-arrow)">
      <title>{l.edges.map(edgeTitle).join('\n')}</title>
    </path>
  )
  // Links between apps run under the cards (only their ends show) unless lit; links inside a card sit on top.
  const between = [...links.values()]
  const within = topo.edges.filter((e) => e.type !== 'connects')

  const v = snap
  const selNode = sel?.kind === 'node' ? topo.nodes.get(sel.id) : undefined

  return (
    <section className="app-graph card">
      <div className="list-head">
        <div className="search-box">
          <span className="search-icon">⌕</span>
          <input
            placeholder={compact ? 'Filter…' : 'Filter by name, app, kind, namespace or status…'}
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
            {lay.nss.size} namespace{lay.nss.size === 1 ? '' : 's'} · {topo.cards.size} apps · {topo.nodes.size} resources
          </span>
        )}
        <span className="spacer" />
        {!compact && <span className="muted small">drag to pan · scroll to zoom · click a resource</span>}
      </div>
      {error && <div className="banner bad">Failed to load the graph: {error}</div>}

      <div className="graph-wrap space" ref={wrap}>
        {topo.nodes.size === 0 && <div className="space-empty">{loading || !topology ? 'Loading…' : 'Nothing matches.'}</div>}
        <svg
          ref={svg}
          className="space-svg"
          onPointerDown={(e) => press(e, null)}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerCancel={() => (drag.current = null)}
          role="img"
          aria-label="Resource map"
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

          <g transform={`translate(${v.tx},${v.ty}) scale(${v.k})`} className={lit ? 'sp-focus' : ''}>
            {[...lay.nss].map(([ns, b]) => (
              <g key={ns} className={`tp-ns ${sel?.kind === 'ns' && sel.ns === ns ? 'sel' : ''}`} transform={`translate(${b.x},${b.y})`}>
                <rect className="tp-ns-box" width={b.w} height={b.h} rx={14} />
                <text className={`tp-ns-label ${namespaces.includes(ns) ? 'filtered' : ''}`} x={18} y={23} onPointerDown={(e) => press(e, { kind: 'ns', ns })}>
                  {ns}
                </text>
              </g>
            ))}

            {between.filter((l) => !l.hot).map(drawLink)}
            {[...topo.cards.values()].map((c) => {
              const b = lay.cards.get(c.key)
              if (!b) return null
              const app = model.apps.get(c.key)
              const s = appStatus(c, app)
              const dim = lit && !c.nodes.some((n) => lit.nodes.has(n.id)) ? 'dim' : ''
              const isSel = sel?.kind === 'card' && sel.key === c.key ? 'sel' : ''
              if (!open.has(c.key)) {
                return (
                  <Bubble
                    key={c.key}
                    card={c}
                    status={s}
                    version={app?.version ?? ''}
                    x={b.x + b.w / 2}
                    y={b.y + b.h / 2}
                    className={`${dim} ${isSel}`}
                    onPointerDown={(e) => press(e, { kind: 'card', key: c.key })}
                    onHover={(on) => setHover(on ? `card:${c.key}` : null)}
                  />
                )
              }
              // Title bar: name and version on the left, health on the right; the version gives way first.
              const room = b.w - 32 - (s.label.length + (s.ready ? s.ready.length + 1 : 0)) * 6.7 - 14 - 25
              const ver = app?.version ? short(app.version, 14) : ''
              const showVer = ver && room - (ver.length + 1) * 6.4 >= Math.min(c.app.length, 8) * 7.6
              const nameMax = Math.floor((room - (showVer ? (ver.length + 1) * 6.4 : 0)) / 7.6)
              return (
                <g key={c.key} className={`tp-card ${c.health} ${c.ghost ? 'ghost' : ''} ${isSel}`} transform={`translate(${b.x},${b.y})`}>
                  <rect className="tp-card-box" width={b.w} height={b.h} rx={10} />
                  <g
                    className="tp-card-head"
                    onPointerDown={(e) => press(e, { kind: 'card', key: c.key })}
                    onPointerEnter={() => setHover(`card:${c.key}`)}
                    onPointerLeave={() => setHover(null)}
                  >
                    <title>{`${c.app}${app?.version ? ` ${app.version}` : ''} · ${s.label}${s.pods ? ` · ${s.pods}` : ''}\nClick to close into a circle`}</title>
                    <rect className="tp-card-headbox" width={b.w} height={CARD_HEAD - 4} rx={10} />
                    <circle className={`tp-card-dot ${c.health}`} cx={14} cy={16} r={4.5} />
                    <text className="tp-card-name" x={25} y={20}>
                      {short(c.app, Math.max(6, nameMax))}
                      {showVer && <tspan className="tp-card-version"> {ver}</tspan>}
                    </text>
                    <text className={`tp-card-health ${c.health}`} x={b.w - 32} y={20} textAnchor="end">
                      {s.label}
                      {s.ready && <tspan className="tp-card-ready"> {s.ready}</tspan>}
                    </text>
                    <circle className="tp-card-close" cx={b.w - 16} cy={16} r={8} />
                    <text className="tp-card-close-x" x={b.w - 16} y={19.5} textAnchor="middle">
                      −
                    </text>
                  </g>
                </g>
              )
            })}

            {within.map(drawEdge)}
            {between.filter((l) => l.hot).map(drawLink)}
            {[...topo.nodes.values()].map((n) => {
              const p = lay.nodes.get(n.id)
              if (!p) return null
              const isSel = sel?.kind === 'node' && sel.id === n.id
              return (
                <g
                  key={n.id}
                  className={`tp-node ${KIND_CLASS[n.kind] ?? 'other'} ${n.health} ${n.outside ? 'ghost' : ''} ${isSel ? 'sel' : ''} ${lit && !lit.nodes.has(n.id) ? 'dim' : ''}`}
                  transform={`translate(${p.x},${p.y})`}
                  onPointerDown={(e) => press(e, { kind: 'node', id: n.id })}
                  onPointerEnter={() => setHover(n.id)}
                  onPointerLeave={() => setHover(null)}
                  onDoubleClick={() => n.pod && openPod(n.pod)}
                >
                  <title>{`${n.kind} ${n.name}${n.status ? `\n${n.status}` : ''}${n.detail ? `\n${n.detail}` : ''}`}</title>
                  {n.kind === 'Pod' ? <circle className="tp-icon" r={ICON / 2} /> : <rect className="tp-icon" x={-ICON / 2} y={-ICON / 2} width={ICON} height={ICON} rx={8} />}
                  <text className={`tp-glyph ${(GLYPH[n.kind] ?? '').length > 4 ? 'long' : ''}`} y={3.5} textAnchor="middle">
                    {GLYPH[n.kind] ?? n.kind.slice(0, 3).toLowerCase()}
                  </text>
                  {n.kind !== 'Pod' && n.health !== 'idle' && <circle className={`tp-health ${n.health}`} cx={ICON / 2 - 2} cy={-ICON / 2 + 2} r={4} />}
                  <text className="tp-name" y={ICON / 2 + 12} textAnchor="middle">
                    {nodeLabel(n)}
                  </text>
                  <text className="tp-sub" y={ICON / 2 + 23} textAnchor="middle">
                    {short(nodeSub(n), 19)}
                  </text>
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
          <button onClick={() => openAll(true)} title="Open every app into its resources">
            ⊞
          </button>
          <button onClick={() => openAll(false)} title="Close every app into a circle">
            ⊟
          </button>
          <span className="space-zoom">{Math.round(v.k * 100)}%</span>
        </div>
        <div className="space-legend">
          <span title="Ring colour: the app's health. Outer segments: one per pod, coloured by its health. Click a circle to see its resources; click the card's title bar to close it again.">
            <i className="lg-bubble" /> app · ring = pods
          </span>
          {LEGEND.map(([kind, title]) => (
            <span key={kind} title={title}>
              <i className={`lg-kind ${KIND_CLASS[kind]}`}>{GLYPH[kind]}</i> {kind === 'PersistentVolumeClaim' ? 'PVC' : kind}
            </span>
          ))}
          <span title="Read from env vars and ConfigMaps (Secrets are not read). Not live traffic.">
            <i className="lg-edge helper" /> configured connection
          </span>
        </div>

        {sel?.kind === 'ns' && model.nss.has(sel.ns) && (
          <InfoPanel
            sel={sel}
            model={model}
            namespaces={namespaces}
            onClose={() => setSel(null)}
            onPickNs={onPickNs}
            onOpenPod={openPod}
            onSelect={(s) => select(fromSelection(s, topo))}
            actions={canAct ? { notify, onChanged } : null}
          />
        )}
        {sel?.kind === 'card' && model.apps.has(sel.key) && (
          <InfoPanel
            sel={{ kind: 'app', key: sel.key }}
            model={model}
            namespaces={namespaces}
            onClose={() => setSel(null)}
            onPickNs={onPickNs}
            onOpenPod={openPod}
            onSelect={(s) => select(fromSelection(s, topo))}
            actions={canAct ? { notify, onChanged } : null}
          />
        )}
        {selNode && (
          <NodePanel
            node={selNode}
            topo={topo}
            model={model}
            namespaces={namespaces}
            onClose={() => setSel(null)}
            onPickNs={onPickNs}
            onOpenPod={openPod}
            onSelect={select}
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

/** Details of a resource: pods and app workloads get the app panel (with its actions); the rest their own. */
function NodePanel({
  node,
  topo,
  model,
  namespaces,
  onClose,
  onPickNs,
  onOpenPod,
  onSelect,
  actions,
}: {
  node: TNode
  topo: Topo
  model: Model
  namespaces: string[]
  onClose: () => void
  onPickNs: (ns: string, additive?: boolean) => void
  onOpenPod: (p: PodSummary) => void
  onSelect: (s: TSel) => void
  actions: { notify: Notify; onChanged: () => void } | null
}) {
  const app = model.apps.get(node.card)
  const appSel: Selection =
    node.kind === 'Pod' && app?.pods.some((p) => p.name === node.name)
      ? { kind: 'pod', key: node.card, pod: node.name }
      : ROW[node.kind] === 0 && node.kind !== 'Ingress' && app && app.app === node.app
        ? { kind: 'app', key: node.card }
        : null
  if (appSel) {
    return (
      <InfoPanel
        sel={appSel}
        model={model}
        namespaces={namespaces}
        onClose={onClose}
        onPickNs={onPickNs}
        onOpenPod={onOpenPod}
        onSelect={(s) => onSelect(fromSelection(s, topo))}
        actions={actions}
      />
    )
  }
  const out = topo.edges.filter((e) => e.from.id === node.id)
  const inc = topo.edges.filter((e) => e.to.id === node.id)
  const link = (e: TEdge, other: TNode, arrow: string) => (
    <button key={e.id} className="ip-row" onClick={() => onSelect({ kind: 'node', id: other.id })} title={e.label ?? undefined}>
      <span className="ip-dim">{arrow}</span>
      <span className={`lg-kind small ${KIND_CLASS[other.kind] ?? ''}`}>{GLYPH[other.kind] ?? other.kind}</span>
      <span className="ip-name">{other.name}</span>
      <span className="ip-dim">{e.label ?? EDGE_VERB[e.type] ?? e.type}</span>
    </button>
  )
  return (
    <ResizablePanel>
      <Head kind={node.kind === 'PersistentVolumeClaim' ? 'PVC' : node.kind} name={node.name} health={node.health} onClose={onClose} />
      <Facts
        items={[
          ['Namespace', node.namespace],
          ['App', node.app],
          ...(node.status ? ([['Status', node.status]] as [string, string][]) : []),
          ...(node.detail ? ([['Detail', node.detail]] as [string, string][]) : []),
        ]}
      />
      {node.outside && <div className="ip-line ip-dim">In a namespace outside the current selection.</div>}
      {node.kind === 'Secret' && <div className="ip-line ip-dim">Named in a pod spec; Red Skull never reads Secrets here.</div>}
      {inc.length > 0 && (
        <div className="ip-sec">
          <div className="ip-k">From</div>
          <div className="ip-list">{inc.map((e) => link(e, e.from, '←'))}</div>
        </div>
      )}
      {out.length > 0 && (
        <div className="ip-sec">
          <div className="ip-k">To</div>
          <div className="ip-list">{out.map((e) => link(e, e.to, '→'))}</div>
        </div>
      )}
      {node.pod && (
        <div className="ip-actions">
          <button onClick={() => onOpenPod(node.pod!)}>Open pod details</button>
        </div>
      )}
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
/* ---------------------------------------------------------------- resource topology: model and layout */

const ICON = 32
const CELL_W = 116
const CELL_H = 92
const CARD_PAD = 12
const CARD_HEAD = 34
const CARD_GAP = 24
const NS_HEAD = 38
const NS_PAD = 18
const NS_GAP = 40
/** A closed app: a circle of this radius in a square cell (room for the pod ring). */
const BUB_R = 64
const BUB = 2 * BUB_R + 26

const KIND_CLASS: Record<string, string> = {
  Deployment: 'k-workload',
  StatefulSet: 'k-workload',
  DaemonSet: 'k-workload',
  ReplicaSet: 'k-rs',
  Pod: 'k-pod',
  Service: 'k-svc',
  Ingress: 'k-ing',
  ConfigMap: 'k-cm',
  Secret: 'k-secret',
  PersistentVolumeClaim: 'k-pvc',
}
const GLYPH: Record<string, string> = {
  Deployment: 'deploy',
  StatefulSet: 'sts',
  DaemonSet: 'ds',
  ReplicaSet: 'rs',
  Pod: 'pod',
  Service: 'svc',
  Ingress: 'ing',
  ConfigMap: 'cm',
  Secret: 'secret',
  PersistentVolumeClaim: 'pvc',
}
const LEGEND: [string, string][] = [
  ['Ingress', 'Routes outside traffic to Services'],
  ['Deployment', 'Workload (Deployment, StatefulSet or DaemonSet): owns the ReplicaSets or pods below it'],
  ['Service', 'Selects pods by label'],
  ['ReplicaSet', 'The current rollout of a Deployment'],
  ['Pod', 'Colour: its health'],
  ['ConfigMap', 'Used as a volume, env or envFrom'],
  ['Secret', 'Named in the pod spec (never read)'],
  ['PersistentVolumeClaim', 'Mounted volume'],
]
const EDGE_VERB: Record<string, string> = {
  owns: 'owns',
  selects: 'selects',
  routes: 'routes to',
  uses: 'uses',
  mounts: 'mounts',
  connects: 'is configured to reach',
}
/** Rows inside an app card, top to bottom. */
const ROW: Record<string, number> = {
  Ingress: 0,
  Deployment: 0,
  StatefulSet: 0,
  DaemonSet: 0,
  Service: 1,
  ReplicaSet: 1,
  Pod: 2,
  ConfigMap: 3,
  Secret: 3,
  PersistentVolumeClaim: 3,
}
/** Rows of an open app's tree; StatefulSets and DaemonSets own their pods, so they sit just above them. */
const TREE_ROW: Record<string, number> = {
  Ingress: 0,
  Deployment: 0,
  Service: 1,
  ReplicaSet: 1,
  StatefulSet: 1,
  DaemonSet: 1,
  Pod: 2,
  ConfigMap: 3,
  Secret: 3,
  PersistentVolumeClaim: 3,
}
/** Bend height per kind of link, so links of different kinds don't run on top of each other. */
const JOG: Record<string, number> = { owns: -5, routes: -5, selects: 0, uses: 5, mounts: 5 }
const ORDER = ['Ingress', 'Service', 'Deployment', 'StatefulSet', 'DaemonSet', 'ReplicaSet', 'Pod', 'ConfigMap', 'Secret', 'PersistentVolumeClaim']

interface TNode extends TopologyNode {
  health: Health
  /** The card (app) it is drawn in: ns/app, companions (<app>-…-agent) folded into their app. */
  card: string
  pod?: PodSummary
}
interface TEdge {
  id: string
  from: TNode
  to: TNode
  type: string
  label: string | null
}
interface TCard {
  key: string
  ns: string
  app: string
  nodes: TNode[]
  health: Health
  ghost: boolean
}
interface Topo {
  nodes: Map<string, TNode>
  cards: Map<string, TCard>
  edges: TEdge[]
}
type TSel = { kind: 'node'; id: string } | { kind: 'ns'; ns: string } | { kind: 'card'; key: string } | null
interface Pt {
  x: number
  y: number
}
interface Box extends Pt {
  w: number
  h: number
}

function buildTopo(t: Topology | null, pods: Map<string, PodSummary>, search: string): Topo {
  const nodes = new Map<string, TNode>()
  const cards = new Map<string, TCard>()
  if (!t) return { nodes, cards, edges: [] }
  const fold = companions(t.nodes.map((n) => keyOf(n.namespace, n.app)))
  for (const n of t.nodes) {
    const pod = n.kind === 'Pod' ? pods.get(`${n.namespace}/${n.name}`) : undefined
    const health: Health = n.kind === 'Pod' ? (pod ? podHealth(pod) : 'idle') : ((n.health as Health | null) ?? 'idle')
    const raw = keyOf(n.namespace, n.app)
    nodes.set(n.id, { ...n, health, pod, card: fold.get(raw)?.base ?? raw })
  }
  // The filter keeps whole cards: those with a resource whose name, kind, app, namespace or status matches.
  const q = search.trim().toLowerCase()
  const keep = new Set<string>()
  for (const n of nodes.values()) {
    if (!q || [n.name, n.kind, n.app, n.namespace, n.status ?? ''].some((s) => s.toLowerCase().includes(q))) keep.add(n.card)
  }
  for (const n of nodes.values()) {
    if (!keep.has(n.card)) {
      nodes.delete(n.id)
      continue
    }
    let c = cards.get(n.card)
    if (!c) {
      const [ns, app] = [n.card.slice(0, n.card.indexOf('/')), n.card.slice(n.card.indexOf('/') + 1)]
      c = { key: n.card, ns, app, nodes: [], health: 'idle', ghost: true }
      cards.set(n.card, c)
    }
    c.nodes.push(n)
    if (!n.outside) c.ghost = false
  }
  for (const c of cards.values()) {
    c.nodes.sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind) || a.name.localeCompare(b.name))
    c.health = worst(c.nodes.filter((n) => ROW[n.kind] !== 3).map((n) => n.health))
  }
  const edges: TEdge[] = []
  for (const e of t.edges) {
    const from = nodes.get(e.from)
    const to = nodes.get(e.to)
    if (from && to) edges.push({ id: `${e.from}>${e.to}>${e.type}`, from, to, type: e.type, label: e.label })
  }
  return { nodes, cards, edges }
}

/**
 * One card per app: its resources in rows (Ingress and workloads; Services and ReplicaSets; pods; ConfigMaps,
 * Secrets and PVCs), at most four to a line, each line centred. Cards fill a namespace box left to right (about as
 * wide as tall), and namespace boxes fill rows, tallest first, about as wide as the view's shape asks.
 */
function layoutTopo(t: Topo, aspect: number, open: Set<string>) {
  const nodes = new Map<string, Pt>()
  const cards = new Map<string, Box>()
  const nss = new Map<string, Box>()

  // Card sizes and node offsets inside each card.
  const inner = new Map<string, { w: number; h: number; at: Map<string, Pt> }>()
  for (const c of t.cards.values()) {
    if (!open.has(c.key)) {
      inner.set(c.key, { w: BUB, h: BUB, at: new Map() })
      continue
    }
    inner.set(c.key, treeLayout(c, t.edges))
  }

  // Apps in layers by their configured connections inside the namespace: callers above what they call, so links
  // run down. Apps with no link inside the namespace come after. Rows are left-aligned, so closed apps form columns
  // and links can run in the gaps between them. Namespaces are ordered the same way: callers first.
  const byNs = new Map<string, TCard[]>()
  for (const c of t.cards.values()) (byNs.get(c.ns) ?? byNs.set(c.ns, []).get(c.ns)!).push(c)
  const links = new Map<string, [string, string]>()
  for (const e of t.edges) if (e.type === 'connects' && e.from.card !== e.to.card && t.cards.has(e.from.card) && t.cards.has(e.to.card)) links.set(`${e.from.card}>${e.to.card}`, [e.from.card, e.to.card])
  const pairs = [...links.values()]
  const nsOf = (k: string) => t.cards.get(k)!.ns
  const nsDepth = depthOf([...byNs.keys()], pairs.map(([a, b]) => [nsOf(a), nsOf(b)]))
  const ghostNs = (ns: string) => byNs.get(ns)!.every((c) => c.ghost)
  const order = [...byNs.keys()].sort((a, b) => Number(ghostNs(a)) - Number(ghostNs(b)) || nsDepth.get(a)! - nsDepth.get(b)! || a.localeCompare(b))
  const blocks: { ns: string; w: number; h: number; place: { key: string; x: number; y: number }[] }[] = []
  for (const ns of order) {
    const list = byNs.get(ns)!.sort((a, b) => Number(a.ghost) - Number(b.ghost) || a.app.localeCompare(b.app))
    const keys = new Set(list.map((c) => c.key))
    const local = pairs.filter(([a, b]) => keys.has(a) && keys.has(b))
    const linked = new Set(local.flat())
    const depth = depthOf([...keys], local)
    const layers: TCard[][] = []
    for (const c of list) if (linked.has(c.key)) (layers[depth.get(c.key)!] ??= []).push(c)
    // Within a layer, under the middle of their callers (fewer crossings).
    const idx = new Map<string, number>()
    const groups = layers.filter(Boolean)
    groups.forEach((layer, li) => {
      if (li > 0) {
        const bary = (c: TCard) => {
          const xs = local.filter(([, b]) => b === c.key).map(([a]) => idx.get(a)).filter((v): v is number => v !== undefined)
          return xs.length ? xs.reduce((s, v) => s + v, 0) / xs.length : 1e9
        }
        layer.sort((a, b) => bary(a) - bary(b))
      }
      layer.forEach((c, i) => idx.set(c.key, i))
    })
    const loose = list.filter((c) => !linked.has(c.key))
    if (loose.length) groups.push(loose)

    const area = list.reduce((s, c) => s + (inner.get(c.key)!.w + CARD_GAP) * (inner.get(c.key)!.h + CARD_GAP), 0)
    const maxW = Math.max(...list.map((c) => inner.get(c.key)!.w), Math.sqrt(area * (order.length === 1 ? aspect : 1.4)), ...groups.slice(0, -1).map((g) => g.reduce((s, c) => s + inner.get(c.key)!.w + CARD_GAP, -CARD_GAP)).filter((v) => v < 1400))
    const place: { key: string; x: number; y: number }[] = []
    let rowY = NS_HEAD
    let w = 0
    for (const g of groups) {
      let x = NS_PAD
      let rowH = 0
      for (const c of g) {
        const b = inner.get(c.key)!
        if (x > NS_PAD && x + b.w > maxW + NS_PAD) {
          x = NS_PAD
          rowY += rowH + CARD_GAP
          rowH = 0
        }
        place.push({ key: c.key, x, y: rowY })
        x += b.w + CARD_GAP
        w = Math.max(w, x - CARD_GAP + NS_PAD)
        rowH = Math.max(rowH, b.h)
      }
      rowY += rowH + CARD_GAP
    }
    blocks.push({ ns, w: Math.max(w, ns.length * 9 + 60), h: rowY - CARD_GAP + NS_PAD, place })
  }
  const total = blocks.reduce((s, b) => s + (b.w + NS_GAP) * (b.h + NS_GAP), 0)
  const rowMax = Math.max(...blocks.map((b) => b.w), Math.sqrt(total * aspect))
  // Namespaces in that order into rows; within a row, top-aligned.
  const rows: { items: typeof blocks; w: number; h: number }[] = []
  for (const b of blocks) {
    const row = rows[rows.length - 1]
    if (row && row.w + NS_GAP + b.w <= rowMax) {
      row.items.push(b)
      row.w += NS_GAP + b.w
      row.h = Math.max(row.h, b.h)
    } else rows.push({ items: [b], w: b.w, h: b.h })
  }
  let y = 0
  for (const row of rows) {
    let x = 0
    for (const b of row.items) {
      nss.set(b.ns, { x, y, w: b.w, h: b.h })
      for (const p of b.place) {
        const c = inner.get(p.key)!
        cards.set(p.key, { x: x + p.x, y: y + p.y, w: c.w, h: c.h })
        for (const [id, q] of c.at) nodes.set(id, { x: x + p.x + q.x, y: y + p.y + q.y })
      }
      x += b.w + NS_GAP
    }
    y += row.h + NS_GAP
  }
  return { nodes, cards, nss }
}

/** The resource, its direct links, and (for workloads, ReplicaSets and pods) the whole ownership chain. */
function neighbourhood(t: Topo, id: string) {
  const nodes = new Set([id])
  const edges = new Set<string>()
  const chain = [id]
  const seenChain = new Set([id])
  while (chain.length) {
    const k = chain.pop()!
    for (const e of t.edges) {
      if (e.type !== 'owns' || (e.from.id !== k && e.to.id !== k)) continue
      edges.add(e.id)
      const other = e.from.id === k ? e.to.id : e.from.id
      nodes.add(other)
      if (!seenChain.has(other) && other !== id && (k === id || e.from.id === k)) {
        seenChain.add(other)
        chain.push(other)
      }
    }
  }
  for (const e of t.edges) {
    if (e.from.id === id || e.to.id === id) {
      edges.add(e.id)
      nodes.add(e.from.id)
      nodes.add(e.to.id)
    }
  }
  return { nodes, edges }
}

/** An app's resources and its links to other apps. */
function cardNeighbourhood(t: Topo, key: string) {
  const nodes = new Set<string>()
  const edges = new Set<string>()
  for (const n of t.cards.get(key)?.nodes ?? []) nodes.add(n.id)
  for (const e of t.edges) {
    if (e.from.card !== key && e.to.card !== key) continue
    edges.add(e.id)
    nodes.add(e.from.id)
    nodes.add(e.to.id)
  }
  return { nodes, edges }
}

interface AppStatus {
  /** Deployment, StatefulSet, DaemonSet or Service. */
  kind: string
  /** Healthy, Degraded, Failing, Scaled to 0, … */
  label: string
  /** "2/2" pods ready, or ''. */
  ready: string
  /** "2 pods", or ''. */
  pods: string
  podHealth: Health[]
}

const HEALTH_LABEL: Record<Health, string> = { ok: 'Healthy', warn: 'Degraded', bad: 'Failing', idle: 'Unknown' }

function appStatus(c: TCard, app: AppM | undefined): AppStatus {
  const workload = c.nodes.find((n) => ['Deployment', 'StatefulSet', 'DaemonSet'].includes(n.kind) && n.app === c.app) ?? c.nodes.find((n) => ['Deployment', 'StatefulSet', 'DaemonSet'].includes(n.kind))
  const pods = c.nodes.filter((n) => n.kind === 'Pod')
  const ok = pods.filter((n) => n.health === 'ok').length
  const label = c.ghost ? 'Outside view' : pods.length ? HEALTH_LABEL[c.health] : app?.scaled.length || workload?.detail === 'replicas 0' ? 'Scaled to 0' : 'No pods'
  return {
    kind: workload?.kind ?? c.nodes[0]?.kind ?? 'App',
    label,
    ready: pods.length ? `${ok}/${pods.length}` : '',
    pods: pods.length ? `${pods.length} pod${pods.length === 1 ? '' : 's'}` : '',
    podHealth: pods.map((n) => n.health),
  }
}

/** A closed app: kind, name, version and health inside a health-coloured circle, one ring segment per pod. */
function Bubble({
  card,
  status,
  version,
  x,
  y,
  className,
  onPointerDown,
  onHover,
}: {
  card: TCard
  status: AppStatus
  version: string
  x: number
  y: number
  className: string
  onPointerDown: (e: ReactPointerEvent) => void
  onHover: (on: boolean) => void
}) {
  const n = Math.min(status.podHealth.length, 36)
  const gap = n > 1 ? 0.12 : 0
  const ringR = BUB_R + 6
  const ver = short(version, 16)
  const verW = ver.length * 6.7 + 16
  const health = card.ghost ? 'idle' : status.label === 'Scaled to 0' || status.label === 'No pods' ? 'idle' : card.health
  return (
    <g
      className={`tp-bub ${health} ${card.ghost ? 'ghost' : ''} ${className}`}
      transform={`translate(${x},${y})`}
      onPointerDown={onPointerDown}
      onPointerEnter={() => onHover(true)}
      onPointerLeave={() => onHover(false)}
    >
      <title>{`${card.app}\n${status.kind} in ${card.ns}${version ? `\nversion ${version}` : ''}\n${status.label}${status.ready ? ` · ${status.ready} pods ready` : ''}\nClick to see its resources`}</title>
      <circle className="tp-bub-glow" r={BUB_R + 2} />
      <circle className="tp-bub-body" r={BUB_R} />
      {n === 1 && <circle className={`tp-bub-pod ${status.podHealth[0]}`} r={ringR} />}
      {n > 1 &&
        status.podHealth.slice(0, n).map((h, i) => {
          const a0 = -Math.PI / 2 + (i * 2 * Math.PI) / n + gap / 2
          const a1 = -Math.PI / 2 + ((i + 1) * 2 * Math.PI) / n - gap / 2
          return <path key={i} className={`tp-bub-pod ${h}`} d={arcPath(ringR, a0, a1)} />
        })}
      {n === 0 && <circle className="tp-bub-pod none" r={ringR} />}
      <text className="tp-bub-kind" y={-34} textAnchor="middle">
        {status.kind.toUpperCase()}
      </text>
      <text className="tp-bub-name" y={-13} textAnchor="middle">
        {short(card.app, 15)}
      </text>
      {ver && (
        <>
          <rect className="tp-bub-ver-box" x={-verW / 2} y={-3} width={verW} height={18} rx={9} />
          <text className="tp-bub-ver" y={10} textAnchor="middle">
            {ver}
          </text>
        </>
      )}
      <text className={`tp-bub-health ${health}`} y={ver ? 31 : 22} textAnchor="middle">
        ● {status.label}
      </text>
      {status.ready && (
        <text className="tp-bub-ready" y={ver ? 44 : 35} textAnchor="middle">
          {status.ready} pods ready
        </text>
      )}
      <g className="tp-bub-plus" transform={`translate(${BUB_R * 0.74},${BUB_R * 0.74})`}>
        <circle r={9} />
        <text y={4} textAnchor="middle">
          +
        </text>
      </g>
    </g>
  )
}

function arcPath(r: number, a0: number, a1: number) {
  const [x0, y0] = [r * Math.cos(a0), r * Math.sin(a0)]
  const [x1, y1] = [r * Math.cos(a1), r * Math.sin(a1)]
  return `M${x0},${y0} A${r},${r} 0 ${a1 - a0 > Math.PI ? 1 : 0} 1 ${x1},${y1}`
}

/**
 * An open app's resources as a tree, so links run straight down: Ingress and Deployment; Service, ReplicaSet,
 * StatefulSet and DaemonSet; pods; ConfigMaps, Secrets and PVCs. The ownership tree is laid out first, each pod in a
 * block as wide as the ConfigMaps, Secrets and PVCs only it uses (they sit right under it), each owner centred over
 * its children, so Deployment → ReplicaSet → Pod is one straight column and no link crosses another pod's block.
 * Services, Ingresses and shared config then take the free spot nearest to what they link to.
 */
function treeLayout(c: TCard, allEdges: TEdge[]) {
  const ids = new Set(c.nodes.map((n) => n.id))
  const byId = new Map(c.nodes.map((n) => [n.id, n]))
  const edges = allEdges.filter((e) => e.type !== 'connects' && ids.has(e.from.id) && ids.has(e.to.id))
  const kids = new Map<string, string[]>()
  const parents = new Map<string, string[]>()
  const owner = new Map<string, string>()
  for (const e of edges) {
    ;(kids.get(e.from.id) ?? kids.set(e.from.id, []).get(e.from.id)!).push(e.to.id)
    ;(parents.get(e.to.id) ?? parents.set(e.to.id, []).get(e.to.id)!).push(e.from.id)
    if (e.type === 'owns' && !owner.has(e.to.id)) owner.set(e.to.id, e.from.id)
  }
  const row = (n: TNode) => TREE_ROW[n.kind] ?? 3
  const byName = (a: TNode, b: TNode) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind) || a.name.localeCompare(b.name)
  const owned = (n: TNode) => (kids.get(n.id) ?? []).filter((k) => owner.get(k) === n.id).map((k) => byId.get(k)!).sort(byName)
  // Config, Secrets and PVCs used by this pod alone.
  const own = (n: TNode) =>
    row(n) !== 2 ? [] : (kids.get(n.id) ?? []).map((k) => byId.get(k)!).filter((k) => row(k) === 3 && (parents.get(k.id) ?? []).length === 1).sort(byName)
  const widths = new Map<string, number>()
  const width = (n: TNode): number => {
    if (!widths.has(n.id)) widths.set(n.id, Math.max(1, row(n) === 2 ? own(n).length : owned(n).reduce((s, k) => s + width(k), 0)))
    return widths.get(n.id)!
  }

  const x = new Map<string, number>()
  const taken: number[][] = [[], [], [], []]
  const put = (n: TNode, at: number) => {
    x.set(n.id, at)
    taken[row(n)].push(at)
  }
  const lay = (n: TNode, start: number) => {
    const w = width(n)
    if (row(n) === 2) own(n).forEach((k, i) => put(k, start + i + (w - own(n).length) / 2))
    else {
      let s = start
      for (const k of owned(n)) {
        lay(k, s)
        s += width(k)
      }
    }
    put(n, start + (w - 1) / 2)
  }
  // Roots of the ownership tree: Deployments, StatefulSets, DaemonSets, lone ReplicaSets and pods.
  const roots = c.nodes.filter((n) => row(n) <= 2 && !owner.has(n.id) && (owned(n).length > 0 || ['Deployment', 'StatefulSet', 'DaemonSet', 'ReplicaSet', 'Pod'].includes(n.kind))).sort(byName)
  let cursor = 0
  for (const r of roots) {
    lay(r, cursor)
    cursor += width(r)
  }

  // Everything else: the free spot nearest to the middle of what it links to (right first on a tie).
  const mean = (list: string[] | undefined) => {
    const xs = (list ?? []).map((id) => x.get(id)).filter((v): v is number => v !== undefined)
    return xs.length ? xs.reduce((s, v) => s + v, 0) / xs.length : null
  }
  const free = (r: number, want: number) => {
    const base = Math.round(want * 2) / 2
    for (let k = 0; k < 400; k++) {
      for (const p of k ? [base + k / 2, base - k / 2] : [base]) if (taken[r].every((o) => Math.abs(o - p) >= 1)) return p
    }
    return base
  }
  const end = () => Math.max(-1, ...[...x.values()]) + 1
  const rest = (list: TNode[], want: (n: TNode) => number | null) => {
    const items = list.filter((n) => !x.has(n.id)).map((n) => ({ n, d: want(n) }))
    items.sort((a, b) => (a.d ?? 1e9) - (b.d ?? 1e9) || byName(a.n, b.n))
    for (const i of items) put(i.n, free(row(i.n), i.d ?? end()))
  }
  rest(c.nodes.filter((n) => row(n) === 1), (n) => mean(kids.get(n.id)))
  rest(c.nodes.filter((n) => row(n) === 0), (n) => mean(kids.get(n.id)))
  rest(c.nodes.filter((n) => row(n) === 2), (n) => mean(parents.get(n.id)))
  rest(c.nodes.filter((n) => row(n) === 3), (n) => mean(parents.get(n.id)))

  const xs = [...x.values()]
  const minX = Math.min(...xs)
  const span = Math.max(...xs) - minX + 1
  // Wide enough for the title bar's name, version and health.
  const w = Math.max(span * CELL_W + 2 * CARD_PAD, 270)
  const left = (w - span * CELL_W) / 2 + CELL_W / 2
  const used = [0, 1, 2, 3].filter((r) => c.nodes.some((n) => row(n) === r))
  const at = new Map<string, Pt>()
  for (const n of c.nodes) at.set(n.id, { x: left + (x.get(n.id)! - minX) * CELL_W, y: CARD_HEAD + used.indexOf(row(n)) * CELL_H + ICON / 2 + 4 })
  return { w, h: CARD_HEAD + used.length * CELL_H - 14, at }
}

/** Longest-path layers: each key one below the deepest key linking to it (cycles stop at the number of keys). */
function depthOf(keys: string[], pairs: [string, string][]) {
  const d = new Map(keys.map((k) => [k, 0]))
  const ok = pairs.filter(([a, b]) => a !== b && d.has(a) && d.has(b))
  for (let i = 0; i < keys.length; i++) {
    let changed = false
    for (const [a, b] of ok) {
      const v = d.get(a)! + 1
      if (v > d.get(b)! && v < keys.length) {
        d.set(b, v)
        changed = true
      }
    }
    if (!changed) break
  }
  return d
}

/** A path through the points with rounded corners. */
function ortho(points: Pt[], r = 7) {
  const pts = points.filter((p, i) => i === 0 || Math.hypot(p.x - points[i - 1].x, p.y - points[i - 1].y) > 0.5)
  let d = `M${pts[0].x},${pts[0].y}`
  for (let i = 1; i < pts.length - 1; i++) {
    const [p, q, n] = [pts[i - 1], pts[i], pts[i + 1]]
    const l1 = Math.hypot(q.x - p.x, q.y - p.y)
    const l2 = Math.hypot(n.x - q.x, n.y - q.y)
    const rr = Math.min(r, l1 / 2, l2 / 2)
    d += ` L${q.x + ((p.x - q.x) / l1) * rr},${q.y + ((p.y - q.y) / l1) * rr} Q${q.x},${q.y} ${q.x + ((n.x - q.x) / l2) * rr},${q.y + ((n.y - q.y) / l2) * rr}`
  }
  const z = pts[pts.length - 1]
  return `${d} L${z.x},${z.y}`
}

/** -1, 0 or 1 by column, so bends of neighbouring parents sit at different heights instead of on top of each other. */
const lane = (x: number, w: number) => ((((Math.round(x / w) % 3) + 3) % 3) - 1)

/** Inside a card: straight down from one icon to the next, with square bends when they are not in line. */
function treePath(a: Pt, b: Pt, type: string) {
  const sy = a.y + ICON / 2 + 1
  const ty = b.y - ICON / 2 - 1
  if (ty <= sy) return `M${a.x},${a.y} L${b.x},${b.y}`
  if (Math.abs(a.x - b.x) < 1) return `M${a.x},${sy} V${ty}`
  // The bend sits just above the child, below the parent's label; each kind of link and parent at its own height.
  const m = ty - 13 + (JOG[type] ?? 0) + lane(a.x, CELL_W) * 3
  return ortho([{ x: a.x, y: sy }, { x: a.x, y: m }, { x: b.x, y: m }, { x: b.x, y: ty }], 6)
}

/** One end of a link between apps: a circle (centre, radius) or a resource in an open card (top: the card's top). */
interface End extends Pt {
  r: number
  top?: number
  /** The open card it sits in: the line runs down beside it, not through it. */
  box?: Box
}

/**
 * Between apps: square lines. They leave a circle at its bottom, and a resource in an open card upwards over the
 * card's top edge. To the next row: one bend. Further: along the gap beside the target's column. They enter a circle
 * at its top (or bottom, from below), and a resource in an open card from above its card.
 */
function connectPath(a: End, b: End) {
  const G = 15
  const st = lane(a.x, 60) * 4
  const start: Pt = a.top !== undefined ? { x: a.x, y: a.y - ICON / 2 - 1 } : { x: a.x, y: a.y + a.r }
  const y0 = a.top !== undefined ? a.top - G + st : a.y + a.r + G + st
  let y1: number
  let fin: Pt
  if (b.top !== undefined) {
    y1 = b.top - G + st
    fin = { x: b.x, y: b.y - ICON / 2 - 3 }
  } else if (b.y - b.r > y0) {
    y1 = b.y - b.r - G + st
    fin = { x: b.x, y: b.y - b.r - 3 }
  } else {
    y1 = b.y + b.r + G + st
    fin = { x: b.x, y: b.y + b.r + 3 }
  }
  if (Math.abs(y1 - y0) < 2 * G + 2) {
    const m = (y0 + y1) / 2
    return ortho([start, { x: a.x, y: m }, { x: b.x, y: m }, fin])
  }
  let cx = b.x + ((b.x >= a.x ? -1 : 1) * (BUB + CARD_GAP)) / 2
  const box = a.box
  if (box && cx > box.x - G && cx < box.x + box.w + G) cx = b.x < box.x + box.w / 2 ? box.x - G : box.x + box.w + G
  return ortho([start, { x: a.x, y: y0 }, { x: cx, y: y0 }, { x: cx, y: y1 }, { x: b.x, y: y1 }, fin])
}

function nodeLabel(n: TNode) {
  // Pods and ReplicaSets carry generated suffixes: keep the end, which tells them apart.
  if ((n.kind === 'Pod' || n.kind === 'ReplicaSet') && n.name.length > 17) return `…${n.name.slice(-15)}`
  return short(n.name, 17)
}

function nodeSub(n: TNode) {
  if (n.kind === 'Pod') return n.pod ? `${n.pod.status} · ${n.pod.readyContainers}/${n.pod.totalContainers}` : (n.status ?? '')
  if (n.kind === 'PersistentVolumeClaim') return [n.status, n.detail].filter(Boolean).join(' · ')
  if (n.kind === 'ConfigMap' || n.kind === 'Secret') return n.kind
  if (n.outside) return `${n.namespace} (outside)`
  return n.status ?? ''
}

/** A Selection from the app details panel, as a resource in the graph. */
function fromSelection(s: Selection, t: Topo): TSel {
  if (!s) return null
  if (s.kind === 'ns') return s
  if (s.kind === 'pod') {
    const ns = s.key.slice(0, s.key.indexOf('/'))
    return { kind: 'node', id: `Pod/${ns}/${s.pod}` }
  }
  const workload = t.cards.get(s.key)?.nodes.find((n) => ROW[n.kind] === 0 && n.kind !== 'Ingress')
  return workload ? { kind: 'node', id: workload.id } : null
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
