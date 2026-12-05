import { useEffect, useMemo, useState } from 'react'
import { api, podHealth, type Health, type Me } from '../api'
import { readQuery, usePoll, writeQuery } from '../hooks'
import PodList from './PodList'
import PodPanel from './PodPanel'
import Sidebar, { type NsStat } from './Sidebar'
import ThemeToggle from './ThemeToggle'
import LoginDetails from './LoginDetails'

const SEVERITY: Record<Health, number> = { bad: 3, warn: 2, ok: 1, idle: 0 }

export default function Dashboard({ me, onSignOut }: { me: Me; onSignOut: () => void }) {
  const [namespace, setNamespace] = useState(() => readQuery('ns'))
  const [search, setSearch] = useState(() => readQuery('q'))
  const [selected, setSelected] = useState<{ ns: string; name: string } | null>(() => {
    const p = readQuery('pod')
    if (!p.includes('/')) return null
    const [ns, name] = p.split('/')
    return { ns, name }
  })
  const [autoRefresh, setAutoRefresh] = useState(true)

  const cluster = usePoll(api.cluster, [], 30000)
  const namespaces = usePoll(api.namespaces, [], 30000)
  // All pods are fetched once and filtered here, so the sidebar can show per-namespace health.
  const pods = usePoll(() => api.pods(''), [], autoRefresh ? 5000 : 0)

  useEffect(() => {
    writeQuery({ ns: namespace, q: search, pod: selected ? `${selected.ns}/${selected.name}` : '' })
  }, [namespace, search, selected])

  const inNs = useMemo(() => (pods.data ?? []).filter((p) => !namespace || p.namespace === namespace), [pods.data, namespace])

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return inNs
    return inNs.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.namespace.toLowerCase().includes(q) ||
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

  const pickNs = (ns: string) => {
    setNamespace(ns)
    if (selected && ns && selected.ns !== ns) setSelected(null)
  }

  const c = cluster.data
  return (
    <div className="shell">
      <Sidebar
        me={me}
        namespaces={namespaces.data ?? []}
        stats={nsStats.m}
        total={nsStats.total}
        current={namespace}
        onPick={pickNs}
        onSignOut={onSignOut}
      />

      <div className="workspace">
        <header className="topbar">
          <div className="crumbs">
            <span className="crumb-root">{c?.context ?? 'cluster'}</span>
            <span className="crumb-sep">/</span>
            <h1>{namespace || 'All namespaces'}</h1>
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
          <label className={`live-toggle ${autoRefresh ? 'on' : ''}`} title="Refresh the pod list every 5 seconds">
            <input type="checkbox" checked={autoRefresh} onChange={(e) => setAutoRefresh(e.target.checked)} />
            {autoRefresh && <span className="live-dot" />}
            {autoRefresh ? 'Live' : 'Paused'}
          </label>
          <button onClick={pods.refresh} title="Refresh now">
            ↻ Refresh
          </button>
          <ThemeToggle />
        </header>

        {/* TEMPORARY (development): remove with components/LoginDetails.tsx */}
        {!selected && <LoginDetails me={me} />}

        <div className="stats">
          <Stat label="Pods" value={stats.total} />
          <Stat label="Containers" value={stats.containers} />
          <Stat label="Healthy" value={stats.ok} tone="ok" />
          <Stat label="Pending" value={stats.warn} tone="warn" />
          <Stat label="Failing" value={stats.bad} tone="bad" />
          <Stat label="Restarts" value={stats.restarts} tone="warn" />
        </div>

        <main className={selected ? 'main split' : 'main'}>
          <PodList
            pods={filtered}
            loading={pods.loading && !pods.data}
            error={pods.error}
            compact={!!selected}
            selected={selected}
            onSelect={(p) => setSelected({ ns: p.namespace, name: p.name })}
            search={search}
            onSearch={setSearch}
          />
          {selected && (
            <PodPanel
              key={`${selected.ns}/${selected.name}`}
              namespace={selected.ns}
              name={selected.name}
              cluster={c}
              onClose={() => setSelected(null)}
            />
          )}
        </main>
      </div>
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
