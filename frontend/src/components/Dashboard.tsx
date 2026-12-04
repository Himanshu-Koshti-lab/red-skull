import { useEffect, useMemo, useState } from 'react'
import { api, podHealth, type Me } from '../api'
import { readQuery, usePoll, writeQuery } from '../hooks'
import PodList from './PodList'
import PodPanel from './PodPanel'
import LoginDetails from './LoginDetails'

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
  const pods = usePoll(() => api.pods(namespace), [namespace], autoRefresh ? 5000 : 0)

  useEffect(() => {
    writeQuery({ ns: namespace, q: search, pod: selected ? `${selected.ns}/${selected.name}` : '' })
  }, [namespace, search, selected])

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    const list = pods.data ?? []
    if (!q) return list
    return list.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.namespace.toLowerCase().includes(q) ||
        p.status.toLowerCase().includes(q) ||
        (p.node ?? '').toLowerCase().includes(q) ||
        p.containers.some((c) => c.image.toLowerCase().includes(q)),
    )
  }, [pods.data, search])

  const stats = useMemo(() => {
    const list = pods.data ?? []
    const by = { ok: 0, warn: 0, bad: 0, idle: 0 }
    let restarts = 0
    let containers = 0
    for (const p of list) {
      by[podHealth(p)]++
      restarts += p.restarts
      containers += p.totalContainers
    }
    return { total: list.length, containers, restarts, ...by }
  }, [pods.data])

  const c = cluster.data
  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <img src="/favicon.svg" alt="" width={22} height={22} />
          <span>Red Skull</span>
        </div>
        <div className="cluster">
          {cluster.error ? (
            <span className="pill bad">cluster unreachable: {cluster.error}</span>
          ) : c ? (
            <>
              <span className="pill" title={c.server}>
                <b>context</b> {c.context}
              </span>
              <span className="pill">
                <b>k8s</b> {c.version}
              </span>
              {c.nodes >= 0 && (
                <span className="pill">
                  <b>nodes</b> {c.nodes}
                </span>
              )}
            </>
          ) : (
            <span className="muted">connecting…</span>
          )}
        </div>
        <div className="spacer" />
        <label className="toggle" title="Refresh the pod list every 5 seconds">
          <input type="checkbox" checked={autoRefresh} onChange={(e) => setAutoRefresh(e.target.checked)} />
          live
          {autoRefresh && <span className="live-dot" />}
        </label>
        <div className="user-chip" title={`Signed in as ${me.username} (${me.roles.join(', ')})`}>
          <span className="avatar small">{me.username.slice(0, 1).toUpperCase()}</span>
          {me.username}
          <span className={`tag ${me.admin ? 'admin' : ''}`}>{me.roles.join(', ')}</span>
        </div>
        <button onClick={onSignOut}>Sign out</button>
      </header>

      {!selected && <LoginDetails me={me} />}

      <div className="toolbar">
        <select value={namespace} onChange={(e) => setNamespace(e.target.value)} aria-label="Namespace">
          <option value="">All namespaces</option>
          {(namespaces.data ?? []).map((n) => (
            <option key={n.name} value={n.name}>
              {n.name}
            </option>
          ))}
        </select>
        <input
          className="search"
          placeholder="Filter by pod, namespace, status, node or image…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <div className="stats">
          <Stat label="pods" value={stats.total} />
          <Stat label="containers" value={stats.containers} />
          <Stat label="healthy" value={stats.ok} tone="ok" />
          <Stat label="pending" value={stats.warn} tone="warn" />
          <Stat label="failing" value={stats.bad} tone="bad" />
          <Stat label="restarts" value={stats.restarts} tone={stats.restarts ? 'warn' : undefined} />
        </div>
        <button onClick={pods.refresh}>Refresh</button>
      </div>

      <main className={selected ? 'main split' : 'main'}>
        <PodList
          pods={filtered}
          loading={pods.loading && !pods.data}
          error={pods.error}
          compact={!!selected}
          selected={selected}
          onSelect={(p) => setSelected({ ns: p.namespace, name: p.name })}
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
  )
}

function Stat({ label, value, tone }: { label: string; value: number; tone?: string }) {
  return (
    <div className={`stat ${tone && value ? tone : ''}`}>
      <span className="stat-value">{value}</span>
      <span className="stat-label">{label}</span>
    </div>
  )
}
