import { useCallback, useEffect, useMemo, useState } from 'react'
import { api, podHealth, type Health, type Me, type PodSummary } from '../api'
import { readQuery, usePoll, writeQuery } from '../hooks'
import { PauseButton, Toast, type Notify } from './Actions'
import AppGraph from './AppGraph'
import PodList from './PodList'
import PodPanel from './PodPanel'
import Sidebar, { type NsStat } from './Sidebar'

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
  const [view, setView] = useState<'list' | 'graph'>(() => (readQuery('view') === 'graph' ? 'graph' : 'list'))

  const cluster = usePoll(api.cluster, [], 30000)
  const namespaces = usePoll(api.namespaces, [], 30000)
  // All pods are fetched once and filtered here, so the sidebar can show per-namespace health.
  const pods = usePoll(() => api.pods(''), [], autoRefresh ? 5000 : 0)
  // Deployments / StatefulSets at 0 replicas: they have no pods, so they come from here to stay visible.
  const scaledDown = usePoll(api.scaledDown, [], autoRefresh ? 10000 : 0)
  // Per namespace: running / paused workloads, for the Pause and Resume buttons and the sidebar's "paused" tag.
  const pauseStates = usePoll(api.pauseStates, [], autoRefresh ? 10000 : 0)
  // Connections change only when apps are redeployed: fetched for the graph view only, and polled slowly.
  const connections = usePoll(() => (view === 'graph' ? api.connections() : Promise.resolve(null)), [view], autoRefresh ? 30000 : 0)
  // The graph's resources and their links, for the selected namespaces.
  const nsKey = nsFilter.join(',')
  const topology = usePoll(() => (view === 'graph' ? api.topology(nsKey ? nsKey.split(',') : []) : Promise.resolve(null)), [view, nsKey], autoRefresh ? 15000 : 0)

  useEffect(() => {
    writeQuery({ ns: nsFilter.join(','), q: search, pod: selected ? `${selected.ns}/${selected.name}` : '', view: view === 'graph' ? 'graph' : '' })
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

  const stats = useMemo(() => {
    const by = { ok: 0, warn: 0, bad: 0, idle: 0 }
    let restarts = 0
    let containers = 0
    for (const p of inNs) {
      by[podHealth(p)]++
      restarts += p.restarts
      containers += p.totalContainers
    }
    return { total: inNs.length, containers, restarts, ...by }
  }, [inNs])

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
  const notify: Notify = useCallback((message, tone = 'ok') => setToast({ message, tone }), [])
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
        me={me}
        namespaces={namespaces.data ?? []}
        stats={nsStats.m}
        total={nsStats.total}
        current={nsFilter}
        onPick={pickNs}
        onPickSet={pickSet}
        paused={pausedNs}
        onSignOut={onSignOut}
      />

      <div className="workspace">
        <header className="topbar">
          <div className="crumbs">
            <span className="crumb-root">{c?.context ?? 'cluster'}</span>
            <span className="crumb-sep">/</span>
            <h1 title={nsFilter.join(', ')}>
              {nsFilter.length === 0 ? 'All namespaces' : nsFilter.length === 1 ? nsFilter[0] : `${nsFilter.length} namespaces`}
            </h1>
          </div>
          <div className="cluster">
            {cluster.error ? (
              <span className="pill bad">cluster unreachable: {cluster.error}</span>
            ) : c ? (
              <>
                <span className="pill" title={c.server}>
                  <b>k8s</b> {c.version}
                </span>
                {c.nodes >= 0 && (
                  <span className="pill">
                    <b>nodes</b> {c.nodes}
                  </span>
                )}
                {c.inCluster && (
                  <span className="pill">
                    <b>mode</b> in-cluster
                  </span>
                )}
              </>
            ) : (
              <span className="muted small">connecting…</span>
            )}
          </div>
          <div className="spacer" />
          {canAct && pauseState && <PauseButton state={pauseState} notify={notify} onDone={afterAction} />}
          <div className="segmented view-switch" role="tablist" aria-label="View">
            <button className={view === 'list' ? 'active' : ''} onClick={() => setView('list')} title="Pods grouped by namespace and app">
              ☰ List
            </button>
            <button className={view === 'graph' ? 'active' : ''} onClick={() => setView('graph')} title="Resources per app: Ingress, Service, workload, ReplicaSet, pods, ConfigMaps, Secrets, PVCs, and how they link">
              ✦ Graph
            </button>
          </div>
          <label className={`live-toggle ${autoRefresh ? 'on' : ''}`} title="Refresh the pod list every 5 seconds">
            <input type="checkbox" checked={autoRefresh} onChange={(e) => setAutoRefresh(e.target.checked)} />
            {autoRefresh && <span className="live-dot" />}
            {autoRefresh ? 'Live' : 'Paused'}
          </label>
          <button
            onClick={() => {
              pods.refresh()
              if (view === 'graph') {
                connections.refresh()
                topology.refresh()
              }
            }}
            title="Refresh now"
          >
            ↻ Refresh
          </button>
        </header>

        <div className="stats">
          <Stat label="Pods" value={stats.total} />
          <Stat label="Containers" value={stats.containers} />
          <Stat label="Healthy" value={stats.ok} tone="ok" />
          <Stat label="Pending" value={stats.warn} tone="warn" />
          <Stat label="Failing" value={stats.bad} tone="bad" />
          <Stat label="Restarts" value={stats.restarts} tone="warn" />
        </div>

        <main className={selected ? 'main split' : 'main'}>
          {view === 'graph' ? (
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
              onSearch={setSearch}
              compact={!!selected}
            />
          ) : (
            <PodList
              pods={filtered}
              scaledDown={idle}
              actions={canAct ? { notify, onChanged: afterAction } : null}
              loading={pods.loading && !pods.data}
              error={pods.error}
              compact={!!selected}
              selected={selected}
              onSelect={(p) => setSelected({ ns: p.namespace, name: p.name })}
              search={search}
              onSearch={setSearch}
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
      </div>
      {toast && <Toast message={toast.message} tone={toast.tone} onClose={() => setToast(null)} />}
    </div>
  )
}

function Stat({ label, value, tone }: { label: string; value: number; tone?: string }) {
  return (
    <div className={`stat ${tone && value ? tone : ''}`}>
      <span className="stat-label">{label}</span>
      <span className="stat-value">{value}</span>
    </div>
  )
}

/** How many pods share the selected pod's workload (undefined while unknown). */
function workloadPods(pods: PodSummary[], ns: string, name: string): number | undefined {
  const p = pods.find((x) => x.namespace === ns && x.name === name)
  if (!p) return undefined
  return pods.filter((x) => x.namespace === ns && x.workloadKind === p.workloadKind && x.workloadName === p.workloadName).length
}
