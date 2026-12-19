import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { api, podHealth, type ClusterInfo, type Health, type Me, type PodSummary, type PortForward, type ScaledDown } from '../api'
import { readQuery, useListening, usePoll, writeQuery } from '../hooks'
import { PauseButton, Toast, type Notify } from './Actions'
import AppGraph from './AppGraph'
import DepMap from './DepMap'
import PodList from './PodList'
import PodPanel from './PodPanel'
import Sidebar, { type NsStat } from './Sidebar'
import UserMenu from './UserMenu'

// three.js is big: the 3D views load it only when one is opened.
const View3D = lazy(() => import('./View3D'))

type View = 'list' | 'graph' | 'map' | '3d' | 'city'

const SEVERITY: Record<Health, number> = { bad: 3, warn: 2, ok: 1, idle: 0 }

export default function Dashboard({ me, onSignOut }: { me: Me; onSignOut: () => void }) {
  // Selected namespaces; empty means all. In the URL as ?ns=a,b.
  const [nsFilter, setNsFilter] = useState<string[]>(() => readQuery('ns').split(',').filter(Boolean))
  const [search, setSearch] = useState(() => readQuery('q'))
  const [selected, setSelected] = useState<{ ns: string; name: string } | null>(() => {
    const p = readQuery('pod')
    if (!p.includes('/')) return null
    const [ns, name] = p.split('/')
    return { ns, name }
  })
  const [autoRefresh, setAutoRefresh] = useState(true)
  const [view, setView] = useState<View>(() => {
    const v = readQuery('view')
    return v === 'graph' || v === 'map' || v === '3d' || v === 'city' ? v : 'list'
  })
  // A URL without ?ns= (and without a pod deep link) starts on the server's default namespaces, once.
  const needsDefault = useRef(!readQuery('ns') && !readQuery('pod'))

  const cluster = usePoll(api.cluster, [], 30000)
  const namespaces = usePoll(api.namespaces, [], 30000)
  // All pods are fetched once and filtered here, so the sidebar can show per-namespace health.
  const pods = usePoll(() => api.pods(''), [], autoRefresh ? 5000 : 0)
  // Deployments / StatefulSets at 0 replicas: they have no pods, so they come from here to stay visible.
  const scaledDown = usePoll(api.scaledDown, [], autoRefresh ? 10000 : 0)
  // Per namespace: running / paused workloads, for the Pause and Resume buttons and the sidebar's "paused" tag.
  const pauseStates = usePoll(api.pauseStates, [], autoRefresh ? 10000 : 0)
  // Connections change only when apps are redeployed: fetched for the graph view only, and polled slowly.
  const connections = usePoll(() => (view !== 'list' ? api.connections() : Promise.resolve(null)), [view], autoRefresh ? 30000 : 0)
  // The graph's resources and their links, for the selected namespaces.
  const nsKey = nsFilter.join(',')
  const topology = usePoll(() => (view === 'graph' ? api.topology(nsKey ? nsKey.split(',') : []) : Promise.resolve(null)), [view, nsKey], autoRefresh ? 15000 : 0)
  // Port-forwards of the main apps (list's Port column): they change with deploys only.
  const ports = usePoll(api.ports, [], 60000)
  const listeningOn = useListening((ports.data ?? []).map((f) => f.localPort))
  const forwards = useMemo(() => {
    const m = new Map<string, { f: PortForward; up: boolean }>()
    for (const f of ports.data ?? []) m.set(`${f.namespace}/${f.app}`, { f, up: !!listeningOn.get(f.localPort) })
    return m
  }, [ports.data, listeningOn])

  useEffect(() => {
    if (!needsDefault.current || !cluster.data || !namespaces.data) return
    needsDefault.current = false
    const have = new Set(namespaces.data.map((n) => n.name))
    const picked = (cluster.data.defaultNamespaces ?? []).filter((n) => have.has(n)).sort()
    if (picked.length) setNsFilter(picked)
  }, [cluster.data, namespaces.data])

  useEffect(() => {
    writeQuery({ ns: nsFilter.join(','), q: search, pod: selected ? `${selected.ns}/${selected.name}` : '', view: view === 'list' ? '' : view })
  }, [nsFilter, search, selected, view])

  const inNs = useMemo(() => {
    const set = new Set(nsFilter)
    return (pods.data ?? []).filter((p) => set.size === 0 || set.has(p.namespace))
  }, [pods.data, nsFilter])

  const idle = useMemo(() => {
    const set = new Set(nsFilter)
    const q = search.trim().toLowerCase()
    return (scaledDown.data ?? []).filter(
      (w) =>
        (set.size === 0 || set.has(w.namespace)) &&
        (!q || [w.name, w.app, w.namespace, w.version ?? '', 'scaled'].some((s) => s.toLowerCase().includes(q))),
    )
  }, [scaledDown.data, nsFilter, search])

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return inNs
    return inNs.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.namespace.toLowerCase().includes(q) ||
        (p.version ?? '').toLowerCase().includes(q) ||
        p.status.toLowerCase().includes(q) ||
        (p.node ?? '').toLowerCase().includes(q) ||
        p.containers.some((c) => c.image.toLowerCase().includes(q)),
    )
  }, [inNs, search])

  const nsStats = useMemo(() => {
    const m = new Map<string, NsStat>()
    const total: NsStat = { pods: 0, health: null }
    const bump = (s: NsStat, h: Health) => {
      s.pods++
      if (!s.health || SEVERITY[h] > SEVERITY[s.health]) s.health = h
    }
    for (const p of pods.data ?? []) {
      const h = podHealth(p)
      const s = m.get(p.namespace) ?? { pods: 0, health: null }
      m.set(p.namespace, s)
      bump(s, h)
      bump(total, h)
    }
    return { m, total }
  }, [pods.data])

  // When the pod list last came in, for the status bar.
  const updated = pods.updatedAt ? new Date(pods.updatedAt) : null

  const stats = useMemo(() => {
    const set = new Set(nsFilter)
    const by = { ok: 0, warn: 0, bad: 0, idle: 0 }
    let restarts = 0
    let containers = 0
    let ready = 0
    let most: PodSummary | null = null
    const apps = new Set<string>()
    for (const p of inNs) {
      by[podHealth(p)]++
      restarts += p.restarts
      containers += p.totalContainers
      ready += p.readyContainers
      apps.add(`${p.namespace}/${p.app}`)
      if (p.restarts > 0 && (!most || p.restarts > most.restarts)) most = p
    }
    const scaled: ScaledDown[] = (scaledDown.data ?? []).filter((w) => set.size === 0 || set.has(w.namespace))
    for (const w of scaled) apps.add(`${w.namespace}/${w.app}`)
    return { total: inNs.length, containers, ready, restarts, most, apps: apps.size, scaled: scaled.length, ...by }
  }, [inNs, scaledDown.data, nsFilter])

  /** ns '' = all namespaces. Additive (a sidebar click) adds or removes one; else shows only `ns`. */
  const pickNs = (ns: string, additive = false) => {
    let next: string[]
    if (!ns) next = []
    else if (additive) next = nsFilter.includes(ns) ? nsFilter.filter((n) => n !== ns) : [...nsFilter, ns].sort()
    else next = [ns]
    setNsFilter(next)
    if (selected && next.length && !next.includes(selected.ns)) setSelected(null)
  }
  /** A group or environment from the sidebar: exactly these namespaces, or all when they are already the selection. */
  const pickSet = (names: string[]) => {
    const same = names.length === nsFilter.length && names.every((n) => nsFilter.includes(n))
    const next = same ? [] : [...names].sort()
    setNsFilter(next)
    if (selected && next.length && !next.includes(selected.ns)) setSelected(null)
  }

  // Write actions (restart / scale / delete pod): ADMIN and switched on on the server; results in a toast.
  const canAct = !!cluster.data?.allowActions
  const [toast, setToast] = useState<{ message: string; tone: 'ok' | 'bad' } | null>(null)
  const notify: Notify = useCallback((message, tone = 'ok') => setToast({ message, tone }), [setToast])
  const refreshPods = pods.refresh
  const refreshIdle = scaledDown.refresh
  const refreshPause = pauseStates.refresh
  const afterAction = useCallback(() => {
    refreshPods()
    refreshIdle()
    refreshPause()
    setTimeout(refreshPods, 1500) // the controller reacts a moment later
  }, [refreshPods, refreshIdle, refreshPause])
  // Pause / Resume act on one namespace: shown when exactly one is selected.
  const pauseState = nsFilter.length === 1 ? (pauseStates.data ?? []).find((s) => s.namespace === nsFilter[0]) : undefined
  const pausedNs = useMemo(
    () => new Set((pauseStates.data ?? []).filter((s) => s.paused > 0 && s.running === 0).map((s) => s.namespace)),
    [pauseStates.data],
  )

  const c = cluster.data
  return (
    <div className="shell">
      <Sidebar
        namespaces={namespaces.data ?? []}
        stats={nsStats.m}
        total={nsStats.total}
        current={nsFilter}
        onPick={pickNs}
        onPickSet={pickSet}
        paused={pausedNs}
      />

      <div className="workspace">
        {/* One toolbar: where you are, the filter, how the cluster and the selected namespaces are doing, the view. */}
        <header className="toolbar">
          <div className="crumbs">
            {/* Several namespaces: the sidebar highlights which; the tooltip names them. */}
            <h1 title={nsFilter.length > 1 ? nsFilter.join(', ') : undefined}>
              {nsFilter.length === 0 ? 'All namespaces' : nsFilter.length === 1 ? nsFilter[0] : `${nsFilter.length} namespaces`}
            </h1>
          </div>
          <div className="search-box">
            <span className="search-icon">⌕</span>
            <input
              placeholder={view === 'map' || view === '3d' || view === 'city' ? 'Highlight apps by name, namespace or status…' : view === 'graph' ? 'Filter by name, app, kind or status…' : 'Filter by pod, status, node or image…'}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            {search && (
              <button className="icon" onClick={() => setSearch('')} title="Clear filter">
                ✕
              </button>
            )}
          </div>
          <ClusterStrip c={c} error={cluster.error} stats={stats} />
          <div className="spacer" />
          {canAct && pauseState && <PauseButton state={pauseState} notify={notify} onDone={afterAction} />}
          <div className="segmented view-switch" role="tablist" aria-label="View">
            <button className={view === 'list' ? 'active' : ''} onClick={() => setView('list')} title="Pods grouped by namespace and app">
              ☰ List
            </button>
            <button className={view === 'graph' ? 'active' : ''} onClick={() => setView('graph')} title="Resources per app: Ingress, Service, workload, ReplicaSet, pods, ConfigMaps, Secrets, PVCs, and how they link">
              ✦ Graph
            </button>
            <button className={view === 'map' ? 'active' : ''} onClick={() => setView('map')} title="Which app depends on which, left to right, and the blast radius if one goes down">
              ⇶ Map
            </button>
            <button className={view === '3d' ? 'active' : ''} onClick={() => setView('3d')} title="The cluster as a galaxy: namespaces are stars, apps planets, pods moons, dependencies streams of packets">
              ⬢ 3D
            </button>
            <button className={view === 'city' ? 'active' : ''} onClick={() => setView('city')} title="The cluster as a city at night: namespaces are districts, apps homes or towers (taller = more apps depend on it), dependencies drones between rooftops">
              ▦ City
            </button>
          </div>
          <UserMenu me={me} onSignOut={onSignOut} />
        </header>

        <main className={selected ? 'main split' : 'main'}>
          {view === '3d' || view === 'city' ? (
            <Suspense fallback={<div className="galaxy space"><div className="space-empty">Loading 3D…</div></div>}>
              <View3D
                key={view}
                mode={view === 'city' ? 'city' : 'galaxy'}
                allPods={pods.data ?? []}
                scaledDown={scaledDown.data ?? []}
                connections={connections.data}
                namespaces={nsFilter}
                search={search}
                loading={pods.loading && !pods.data}
                error={pods.error ?? connections.error}
                onSelect={(p) => setSelected({ ns: p.namespace, name: p.name })}
                onClosePod={() => setSelected(null)}
                compact={!!selected}
              />
            </Suspense>
          ) : view === 'map' ? (
            <DepMap
              allPods={pods.data ?? []}
              scaledDown={scaledDown.data ?? []}
              connections={connections.data}
              namespaces={nsFilter}
              search={search}
              loading={pods.loading && !pods.data}
              error={pods.error ?? connections.error}
              onSelect={(p) => setSelected({ ns: p.namespace, name: p.name })}
              onClosePod={() => setSelected(null)}
              compact={!!selected}
            />
          ) : view === 'graph' ? (
            <AppGraph
              pods={filtered}
              scaledDown={idle}
              allPods={pods.data ?? []}
              connections={connections.data}
              topology={topology.data}
              loading={pods.loading && !pods.data}
              error={pods.error ?? topology.error ?? connections.error}
              namespaces={nsFilter}
              selected={selected}
              onSelect={(p) => setSelected({ ns: p.namespace, name: p.name })}
              onPickNs={pickNs}
              canAct={canAct}
              notify={notify}
              onChanged={afterAction}
              search={search}
              compact={!!selected}
            />
          ) : (
            <PodList
              pods={filtered}
              scaledDown={idle}
              actions={canAct ? { notify, onChanged: afterAction } : null}
              forwards={forwards}
              notify={notify}
              loading={pods.loading && !pods.data}
              error={pods.error}
              compact={!!selected}
              selected={selected}
              onSelect={(p) => setSelected({ ns: p.namespace, name: p.name })}
              search={search}
            />
          )}
          {selected && (
            <PodPanel
              key={`${selected.ns}/${selected.name}`}
              namespace={selected.ns}
              name={selected.name}
              cluster={c}
              onClose={() => setSelected(null)}
              canAct={canAct}
              notify={notify}
              onChanged={afterAction}
              podCount={workloadPods(pods.data ?? [], selected.ns, selected.name)}
            />
          )}
        </main>

        <footer className="statusbar">
          <button className={`seg seg-btn ${autoRefresh ? 'live' : ''}`} onClick={() => setAutoRefresh((v) => !v)} title={autoRefresh ? 'Pause the refresh' : 'Refresh the pod list every 5 seconds'}>
            {autoRefresh ? <span className="live-dot" /> : <span className="dot small idle" />}
            {autoRefresh ? 'live · every 5 s' : 'paused'}
          </button>
          <span className="seg" title={updated?.toLocaleString()}>
            {pods.error ? <span className="bad-text">refresh failed: {pods.error}</span> : updated ? `updated ${updated.toLocaleTimeString()}` : 'loading…'}
          </span>
          <button
            className="seg seg-btn"
            onClick={() => {
              pods.refresh()
              scaledDown.refresh()
              if (view !== 'list') connections.refresh()
              if (view === 'graph') topology.refresh()
            }}
            title="Refresh now"
          >
            ↻ refresh
          </button>
          <span className="seg" title={canAct ? 'Restart, scale, pause and delete pod are on for you' : 'Actions are off for you or on the server'}>
            {canAct ? 'actions on' : 'read-only'}
          </span>
        </footer>
      </div>
      {toast && <Toast message={toast.message} tone={toast.tone} onClose={() => setToast(null)} />}
    </div>
  )
}

/** Small line icons (16 px grid, stroke = currentColor) for the cluster strip. */
const ICONS: Record<string, ReactNode> = {
  // Helm wheel: the cluster.
  cluster: (
    <>
      <circle cx="8" cy="8" r="4.2" />
      <circle cx="8" cy="8" r="1.3" />
      <path d="M8 1.5v2.3M8 12.2v2.3M1.5 8h2.3M12.2 8h2.3M3.4 3.4l1.6 1.6M11 11l1.6 1.6M3.4 12.6L5 11M11 5l1.6-1.6" />
    </>
  ),
  pods: <path d="M8 1.8l5.6 3.1v6.2L8 14.2l-5.6-3.1V4.9zM2.4 4.9L8 8l5.6-3.1M8 8v6.2" />,
  apps: <path d="M8 2l6 3-6 3-6-3zM2 8l6 3 6-3M2 11l6 3 6-3" />,
  containers: (
    <>
      <rect x="2" y="3" width="12" height="10" rx="1.5" />
      <path d="M5.5 3v10M10.5 3v10" />
    </>
  ),
  restarts: <path d="M13.5 8A5.5 5.5 0 1 1 11.9 4.1M13.5 2.2v3.2h-3.2" />,
}

function Icon({ name }: { name: keyof typeof ICONS }) {
  return (
    <svg className="cl-icon" viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {ICONS[name]}
    </svg>
  )
}

/** One item of the cluster strip: icon, number, what it counts, and a short note. */
function Item({ icon, value, label, note, tone, title }: { icon: string; value: ReactNode; label: string; note?: ReactNode; tone?: string; title?: string }) {
  return (
    <div className={`cl-item ${tone ?? ''}`} title={title}>
      <Icon name={icon} />
      <b className="cl-num">{value}</b>
      <span className="cl-label">{label}</span>
      {note && <span className="cl-note">{note}</span>}
    </div>
  )
}

interface Stats {
  total: number
  containers: number
  ready: number
  restarts: number
  most: PodSummary | null
  apps: number
  scaled: number
  ok: number
  warn: number
  bad: number
}

/**
 * The cluster, said once, inside the toolbar: where it is, then how the selected namespaces are doing, an icon and a
 * number each; the details are in the tooltips. The namespaces are named left of the filter; refresh state is in the
 * status bar.
 */
function ClusterStrip({ c, error, stats }: { c: ClusterInfo | null; error: string | null; stats: Stats }) {
  const share = (n: number) => (stats.total ? `${(n / stats.total) * 100}%` : '0')
  const where = c ? `${c.inCluster ? 'in-cluster' : c.context} · Kubernetes ${c.version}${c.nodes >= 0 ? ` · ${c.nodes} node${c.nodes === 1 ? '' : 's'}` : ''}\n${c.server}` : ''
  return (
    <div className={`cl-strip ${error ? 'down' : ''}`}>
      <div className="cl-item cl-where" title={error ? `cluster unreachable: ${error}` : where}>
        <span className={`dot small ${error ? 'bad' : c ? 'ok' : 'idle'}`} />
        <Icon name="cluster" />
        {error ? (
          <span className="bad-text cl-err">unreachable</span>
        ) : c ? (
          <span className="cl-meta">
            <b>k8s {c.version}</b>
            {c.nodes >= 0 && <span>{c.nodes} node{c.nodes === 1 ? '' : 's'}</span>}
          </span>
        ) : (
          <span className="muted">…</span>
        )}
      </div>
      <Item
        icon="pods"
        value={stats.total}
        label="pods"
        tone={stats.bad ? 'bad' : stats.warn ? 'warn' : ''}
        title={`${stats.ok} healthy · ${stats.warn} pending · ${stats.bad} failing`}
        note={
          <>
            <span className="health-bar">
              <i className="ok" style={{ width: share(stats.ok) }} />
              <i className="warn" style={{ width: share(stats.warn) }} />
              <i className="bad" style={{ width: share(stats.bad) }} />
            </span>
            {stats.bad > 0 && <span className="bad-text">{stats.bad} failing</span>}
            {!stats.bad && stats.warn > 0 && <span className="warn-text">{stats.warn} pending</span>}
          </>
        }
      />
      <Item icon="apps" value={stats.apps} label="apps" title={stats.scaled ? `${stats.scaled} scaled to 0` : 'none scaled to 0'} note={stats.scaled ? `${stats.scaled} scaled to 0` : undefined} />
      <Item
        icon="containers"
        value={stats.containers}
        label="containers"
        tone={stats.ready < stats.containers ? 'warn' : ''}
        title={stats.ready === stats.containers ? `${stats.containers} containers, all ready` : `${stats.containers} containers, ${stats.containers - stats.ready} not ready`}
        note={stats.ready < stats.containers ? `${stats.containers - stats.ready} not ready` : undefined}
      />
      <Item
        icon="restarts"
        value={stats.restarts}
        label="restarts"
        tone={stats.restarts ? 'warn' : ''}
        title={stats.most ? `Most: ${stats.most.name} (${stats.most.restarts})` : 'No restarts'}
      />
    </div>
  )
}

/** How many pods share the selected pod's workload (undefined while unknown). */
function workloadPods(pods: PodSummary[], ns: string, name: string): number | undefined {
  const p = pods.find((x) => x.namespace === ns && x.name === name)
  if (!p) return undefined
  return pods.filter((x) => x.namespace === ns && x.workloadKind === p.workloadKind && x.workloadName === p.workloadName).length
}
