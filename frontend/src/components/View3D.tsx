import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { podHealth, type Connection, type Health, type PodSummary, type ScaledDown } from '../api'
import { buildModel, reachability, type MApp, type Model, type Reach } from './depModel'
import { createEngine, type Callbacks, type Engine } from './scene3d/engine'
import type { Mode } from './scene3d/shared'

/*
 * The 3D views, loaded only when one is opened (three.js is big). Same data as the Map view, two worlds:
 * - galaxy: namespaces are stars, apps planets on orbits (size = pods, colour = health), pods moons;
 *   a ring round a planet means restarts.
 * - city: namespaces are districts, apps buildings: homes when nothing depends on them, towers taller the more apps
 *   lean on them; windows in the health colour, pods as roof lights, a blinking antenna for restarts.
 * Both: dependency arcs carry packets from caller to callee (rose into a failing app, fading before an app at 0),
 * failing apps send shockwaves, apps at risk flicker. Click an app to follow it and see its blast radius,
 * double-click to open its pod, click a namespace to fly there, or take the tour.
 */

interface Props {
  mode: Mode
  allPods: PodSummary[]
  scaledDown: ScaledDown[]
  connections: Connection[] | null
  namespaces: string[]
  search: string
  loading: boolean
  error: string | null
  onSelect: (p: PodSummary) => void
  onClosePod: () => void
  compact: boolean
}

const HEALTH_LABEL: Record<Health, string> = { ok: 'Healthy', warn: 'Degraded', bad: 'Failing', idle: 'No pods' }
const SEVERITY: Record<Health, number> = { bad: 3, warn: 2, ok: 1, idle: 0 }

export default function View3D({ mode, allPods, scaledDown, connections, namespaces, search, loading, error, onSelect, onClosePod, compact }: Props) {
  const [host, setHost] = useState<HTMLDivElement | null>(null)
  const labelsRef = useRef<HTMLDivElement>(null)
  const [engine, setEngine] = useState<Engine | null>(null)
  const [glError, setGlError] = useState<string | null>(null)
  const [focus, setFocus] = useState<string | null>(null)
  const [paused, setPaused] = useState(false)
  const [spin, setSpin] = useState(false)
  const [tour, setTour] = useState(false)

  const model = useMemo(() => buildModel(allPods, scaledDown, connections ?? [], namespaces), [allPods, scaledDown, connections, namespaces])
  const reach = useMemo(() => reachability(model.apps, model.edges), [model])
  // Rebuild the scene only when something visible changed, not on every poll.
  const sig = useMemo(() => {
    const apps = [...model.apps.values(), ...model.lonely.values()].map((a) => `${a.key}|${a.health}|${a.scaled}|${a.outside}|${a.pods.map((p) => `${p.name}:${podHealth(p)}:${p.restarts}`).join(',')}`)
    return `${apps.sort().join(';')}#${model.edges.map((e) => `${e.from}>${e.to}:${e.helper}`).sort().join(';')}`
  }, [model])
  const latest = useRef({ model, reach })
  const cb = useRef<Callbacks>({ pick: () => {}, open: () => {} })
  useLayoutEffect(() => {
    latest.current = { model, reach }
    cb.current = {
      pick: (key) => {
        setTour(false)
        if (key && compact) onClosePod()
        setFocus((f) => (key && f === key && !compact ? null : key))
      },
      open: (key) => {
        const a = latest.current.model.apps.get(key) ?? latest.current.model.lonely.get(key)
        if (a?.pods[0]) onSelect(a.pods[0])
      },
    }
  })

  const ready = !!connections
  useEffect(() => {
    if (!host || !labelsRef.current || !ready) return
    let e: Engine
    try {
      e = createEngine(mode, host, labelsRef.current, cb)
    } catch (err) {
      setGlError(err instanceof Error ? err.message : String(err))
      return
    }
    setEngine(e)
    return () => {
      e.dispose()
      setEngine(null)
    }
  }, [host, ready, mode])

  useEffect(() => {
    if (engine) engine.setWorld(latest.current.model, latest.current.reach)
  }, [engine, sig])

  useEffect(() => {
    if (!engine) return
    engine.set({ search, paused })
    engine.setAutoRotate(spin)
  }, [engine, search, paused, spin])

  const known = (k: string | null) => !!k && (model.apps.has(k) || model.lonely.has(k))
  const current = known(focus) ? focus : null
  // A new focus flies there; a data refresh rebuilt the scene, so the camera re-attaches without zooming.
  const flown = useRef<string | null>(null)
  useEffect(() => {
    if (!engine) return
    engine.set({ focus: current })
    if (current) engine.flyTo(current, flown.current !== current)
    else engine.unfollow()
    flown.current = current
  }, [engine, current, sig])
  useEffect(() => () => void (flown.current = null), [engine])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      setFocus(null)
      setTour(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // The tour: the sickest apps first, a few seconds each.
  const order = useMemo(
    () =>
      [...model.apps.values(), ...model.lonely.values()]
        .filter((a) => !a.outside)
        .sort((x, y) => SEVERITY[y.health] - SEVERITY[x.health] || (reach.up.get(y.key)?.size ?? 0) - (reach.up.get(x.key)?.size ?? 0) || x.key.localeCompare(y.key))
        .map((a) => a.key),
    [model, reach],
  )
  useEffect(() => {
    if (!tour || !order.length) return
    let i = 0
    const id = setInterval(() => setFocus(order[++i % order.length]), 5000)
    return () => clearInterval(id)
  }, [tour, order])

  const all = [...model.apps.values(), ...model.lonely.values()]
  const counts = {
    ns: new Set(all.map((a) => a.ns)).size,
    apps: all.length,
    pods: all.reduce((n, a) => n + a.pods.length, 0),
    links: model.edges.length,
    bad: all.filter((a) => a.health === 'bad').length,
    risk: reach.risk.size,
  }
  const sel = current ? (model.apps.get(current) ?? model.lonely.get(current)!) : null
  const city = mode === 'city'
  const homes = all.filter((a) => !(reach.up.get(a.key)?.size ?? 0)).length
  const s = (n: number, one: string, many = `${one}s`) => (
    <>
      <b>{n}</b> {n === 1 ? one : many}
    </>
  )

  return (
    <div className={`galaxy space ${mode} ${compact ? 'compact' : ''}`}>
      <div ref={setHost} className="g3-host">
        <div ref={labelsRef} className="g3-labels" />
      </div>
      {glError ? (
        <div className="space-empty">3D needs WebGL, which this browser could not start: {glError}</div>
      ) : error && !connections ? (
        <div className="space-empty">Could not load connections: {error}</div>
      ) : loading || !connections ? (
        <div className="space-empty">{city ? 'Building the city…' : 'Charting the galaxy…'}</div>
      ) : all.length === 0 ? (
        <div className="space-empty">No apps in these namespaces.</div>
      ) : null}

      <div className="g3-hud">
        {city ? (
          <>
            {s(counts.ns, 'district')} · {s(homes, 'home')} · {s(counts.apps - homes, 'tower')} · {s(counts.pods, 'pod')} · {s(counts.links, 'link')}
          </>
        ) : (
          <>
            {s(counts.ns, 'star')} · {s(counts.apps, 'planet')} · {s(counts.pods, 'moon')} · {s(counts.links, 'link')}
          </>
        )}
        {counts.bad > 0 && <span className="bad-text"> · {counts.bad} failing</span>}
        {counts.risk > 0 && <span className="warn-text"> · {counts.risk} at risk</span>}
      </div>

      <div className="space-legend g3-legend">
        {city ? (
          <>
            <span><i className="lg-district" />namespace</span>
            <span><i className="lg-home" />home: leaf app</span>
            <span><i className="lg-tower" />tower: height = dependents</span>
            <span><i className="lg-moon" />pod</span>
            <span><i className="lg-beacon" />restarts</span>
            <span><i className="lg-shock" />failing</span>
            <span><i className="lg-edge" />depends on</span>
          </>
        ) : (
          <>
            <span><i className="lg-sun" />namespace</span>
            <span><i className="lg-planet" />app</span>
            <span><i className="lg-moon" />pod</span>
            <span><i className="lg-ring" />restarts</span>
            <span><i className="lg-shock" />failing</span>
            <span><i className="lg-edge" />depends on</span>
          </>
        )}
      </div>

      <div className="space-controls g3-controls">
        <button onClick={() => engine?.reset()} title={city ? 'Back to the whole city' : 'Back to the whole galaxy'}>⌂</button>
        <button className={paused ? 'on' : ''} onClick={() => setPaused((v) => !v)} title={paused ? 'Set it moving again' : city ? 'Freeze the traffic and packets' : 'Freeze the orbits'}>
          {paused ? '▶' : '❚❚'}
        </button>
        <button className={spin ? 'on' : ''} onClick={() => setSpin((v) => !v)} title={city ? 'Circle the city' : 'Spin the camera round the galaxy'}>⟳</button>
        <button
          className={tour ? 'on' : ''}
          onClick={() => {
            if (!tour && order.length) setFocus(order[0])
            setTour(!tour)
          }}
          title="Tour: fly from app to app, failing ones first (Esc stops)">
          ✈
        </button>
      </div>

      {sel && <Card app={sel} model={model} reach={reach} onPick={setFocus} onSelect={onSelect} onClose={() => setFocus(null)} tour={tour} />}
    </div>
  )
}

function Card({ app, model, reach, onPick, onSelect, onClose, tour }: {
  app: MApp
  model: Model
  reach: Reach
  onPick: (k: string) => void
  onSelect: (p: PodSummary) => void
  onClose: () => void
  tour: boolean
}) {
  const name = (k: string) => (model.apps.get(k) ?? model.lonely.get(k))?.name ?? k
  const out = model.edges.filter((e) => e.from === app.key)
  const inc = model.edges.filter((e) => e.to === app.key)
  const blast = reach.up.get(app.key)?.size ?? 0
  const risk = reach.risk.get(app.key)
  const restarts = app.pods.reduce((n, p) => n + p.restarts, 0)
  return (
    <div className="g3-card">
      <div className="g3-card-head">
        <span className={`dot ${app.health}`} />
        <div>
          <b>{app.name}</b>
          <small>{app.ns}{app.helpers.length ? ` · with ${app.helpers.join(', ')}` : ''}</small>
        </div>
        <button className="icon" onClick={onClose} title="Close (Esc)">✕</button>
      </div>
      <div className="g3-facts">
        <span className={`${app.health}-text`}>{app.scaled ? 'Scaled to 0' : HEALTH_LABEL[app.health]}</span>
        <span>{app.pods.length} pod{app.pods.length === 1 ? '' : 's'}</span>
        {restarts > 0 && <span className="warn-text">{restarts} restart{restarts === 1 ? '' : 's'}</span>}
        {tour && <span className="g3-touring">touring</span>}
      </div>
      {blast > 0 && (
        <div className="g3-blast">
          Blast radius: <b>{blast}</b> app{blast === 1 ? '' : 's'} go{blast === 1 ? 'es' : ''} down with it
        </div>
      )}
      {risk && (
        <div className="g3-risk">
          At risk: leans on {risk.map((k) => name(k)).join(', ')}
        </div>
      )}
      {out.length > 0 && (
        <div className="g3-links">
          <h4>Depends on</h4>
          {out.map((e) => (
            <button key={e.to} className="needs" onClick={() => onPick(e.to)} title={e.via.join('\n')}>→ {name(e.to)}</button>
          ))}
        </div>
      )}
      {inc.length > 0 && (
        <div className="g3-links">
          <h4>Used by</h4>
          {inc.map((e) => (
            <button key={e.from} className="impacted" onClick={() => onPick(e.from)} title={e.via.join('\n')}>← {name(e.from)}</button>
          ))}
        </div>
      )}
      {app.pods.length > 0 && (
        <div className="g3-pods">
          <h4>Pods</h4>
          {app.pods.slice(0, 10).map((p) => (
            <button key={p.name} onClick={() => onSelect(p)} title="Open the pod">
              <span className={`dot small ${podHealth(p)}`} />
              <span className="g3-pod-name">{p.name}</span>
              <span className="muted">{p.status}{p.restarts ? ` · ↻${p.restarts}` : ''}</span>
            </button>
          ))}
          {app.pods.length > 10 && <span className="muted">+{app.pods.length - 10} more</span>}
        </div>
      )}
    </div>
  )
}
