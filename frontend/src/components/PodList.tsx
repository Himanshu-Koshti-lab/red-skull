import { Fragment, useEffect, useMemo, useState } from 'react'
import { age, podHealth, type Health, type PodSummary, type PortForward, type ScaledDown } from '../api'
import { companions } from '../apps'
import { ScaleUp, type Notify } from './Actions'
import { versionsOf } from '../format'

type SortKey = 'name' | 'version' | 'status' | 'restarts' | 'age' | 'node'

interface Props {
  pods: PodSummary[]
  /** Workloads at 0 replicas: shown as apps without pods, with Scale for ADMINs. */
  scaledDown: ScaledDown[]
  actions: { notify: Notify; onChanged: () => void } | null
  /** Port-forwards by "namespace/app", and whether each answers on this machine. */
  forwards: Map<string, { f: PortForward; up: boolean }>
  notify: Notify
  loading: boolean
  error: string | null
  /** Narrow layout (detail panel open): hide the less important columns. */
  compact: boolean
  selected: { ns: string; name: string } | null
  onSelect: (p: PodSummary) => void
}

interface AppGroup {
  key: string
  app: string
  workloads: string[]
  pods: PodSummary[]
  /** Its workloads at 0 replicas (the only thing an app without pods has). */
  scaled: ScaledDown[]
  health: Health
  ready: number
  total: number
  restarts: number
  /** The versions its pods run, most common first: several while a rollout is under way. */
  versions: { version: string; count: number }[]
}

interface NsGroup {
  ns: string
  apps: AppGroup[]
  pods: number
  restarts: number
  counts: Record<Health, number>
}

const SEVERITY: Record<Health, number> = { bad: 3, warn: 2, ok: 1, idle: 0 }
const COLLAPSED_KEY = 'redskull.collapsed'

export default function PodList({ pods, scaledDown, actions, forwards, notify, loading, error, compact, selected, onSelect }: Props) {
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: 'name', dir: 1 })
  const [collapsed, setCollapsed] = useState<Set<string>>(() => {
    try {
      return new Set(JSON.parse(localStorage.getItem(COLLAPSED_KEY) ?? '[]'))
    } catch {
      return new Set()
    }
  })

  useEffect(() => {
    localStorage.setItem(COLLAPSED_KEY, JSON.stringify([...collapsed]))
  }, [collapsed])

  const toggle = (key: string) =>
    setCollapsed((c) => {
      const n = new Set(c)
      if (n.has(key)) n.delete(key)
      else n.add(key)
      return n
    })

  const groups = useMemo(() => buildGroups(pods, scaledDown, sort), [pods, scaledDown, sort])

  // Make sure the selected pod is visible (e.g. when opened from a deep link).
  useEffect(() => {
    if (!selected) return
    const p = pods.find((x) => x.namespace === selected.ns && x.name === selected.name)
    if (!p) return
    const app = groups.find((g) => g.ns === p.namespace)?.apps.find((a) => a.pods.includes(p))
    const keys = [`ns:${p.namespace}`, app?.key ?? `app:${p.namespace}/${p.app}`]
    setCollapsed((c) => (keys.some((k) => c.has(k)) ? new Set([...c].filter((k) => !keys.includes(k))) : c))
  }, [selected, pods, groups])

  const cols = compact ? 7 : 11

  const th = (key: SortKey, label: string) => (
    <th
      onClick={() => setSort((s) => ({ key, dir: s.key === key ? (-s.dir as 1 | -1) : 1 }))}
      className={sort.key === key ? 'sorted' : ''}
    >
      {label}
      {sort.key === key && <span className="arrow">{sort.dir === 1 ? '▲' : '▼'}</span>}
    </th>
  )

  return (
    <section className="pod-list card">
      {error && <div className="banner bad">Failed to load pods: {error}</div>}
      <div className="table-wrap">
        <table className="grouped">
          <thead>
            <tr>
              <th style={{ width: 18 }} />
              {th('name', 'Pod')}
              {th('version', 'Version')}
              <th>Ready</th>
              {th('status', 'Status')}
              {th('restarts', 'Restarts')}
              {!compact && <th>Containers</th>}
              {!compact && th('node', 'Node')}
              {!compact && <th>IP</th>}
              {!compact && <th title="Port-forward to this machine: click to open, or copy the command">Port</th>}
              {th('age', 'Age')}
            </tr>
          </thead>
          <tbody>
            {loading && (
              <tr>
                <td colSpan={cols} className="empty">
                  Loading pods…
                </td>
              </tr>
            )}
            {!loading && groups.length === 0 && !error && (
              <tr>
                <td colSpan={cols} className="empty">
                  No pods match.
                </td>
              </tr>
            )}
            {groups.map((g) => {
              const nsKey = `ns:${g.ns}`
              // One namespace: the top bar names it and the header counts it, so it gets no row of its own.
              const single = groups.length === 1
              const nsOpen = single || !collapsed.has(nsKey)
              return (
                <Fragment key={nsKey}>
                  {!single && <tr className="group-ns" onClick={() => toggle(nsKey)}>
                    <td colSpan={cols}>
                      <span className={`caret ${nsOpen ? 'open' : ''}`} />
                      <span className="ns-name">{g.ns}</span>
                      <span className="muted small">
                        {g.apps.length} app{g.apps.length === 1 ? '' : 's'} · {g.pods} pod{g.pods === 1 ? '' : 's'}
                      </span>
                      <span className="health-counts">
                        {(['ok', 'warn', 'bad', 'idle'] as Health[])
                          .filter((h) => g.counts[h])
                          .map((h) => (
                            <span key={h} className={`hc ${h}`} title={LABEL[h]}>
                              <span className={`dot small ${h}`} />
                              {g.counts[h]}
                            </span>
                          ))}
                        {g.restarts > 0 && (
                          <span className="hc restarts" title="restarts">
                            ↻ {g.restarts}
                          </span>
                        )}
                      </span>
                    </td>
                  </tr>}
                  {nsOpen &&
                    g.apps.map((a) => {
                      const appOpen = !collapsed.has(a.key)
                      return (
                        <Fragment key={a.key}>
                          <tr className="group-app" onClick={() => toggle(a.key)}>
                            <td>
                              <span className={`dot ${a.health}`} />
                            </td>
                            <td colSpan={cols - 1}>
                              <span className={`caret ${appOpen ? 'open' : ''}`} />
                              <span className="app-name">{a.app}</span>
                              {a.versions.length > 1 && (
                                <span
                                  className="tag version mixed"
                                  title={`Pods run different versions:\n${a.versions.map((v) => `${v.version} ×${v.count}`).join('\n')}`}
                                >
                                  {a.versions.length} versions
                                </span>
                              )}
                              {a.pods.length === 0 && a.scaled[0]?.version && (
                                <span className="tag version" title={`Version ${a.scaled[0].version}`}>
                                  {a.scaled[0].version}
                                </span>
                              )}
                              {a.workloads.map((w) => (
                                <span key={w} className="tag">
                                  {w}
                                </span>
                              ))}
                              {/* Totals only when they add something: one pod's row already shows its own. */}
                              {(a.pods.length > 1 || (a.pods.length === 0 && a.scaled.length === 0)) && (
                                <span className="muted small app-meta">
                                  {a.pods.length === 0 ? 'no pods' : `${a.pods.length} pods · ${a.ready}/${a.total} containers ready`}
                                </span>
                              )}
                              {a.pods.length > 1 && a.restarts > 0 && <span className="hc restarts">↻ {a.restarts}</span>}
                              {a.scaled.map((w) => (
                                <span key={w.name} className="scaled-zero">
                                  <span className="tag scaled" title={`${w.kind} ${w.name} has 0 replicas`}>
                                    {w.kind === 'Deployment' && w.name === a.app ? '' : `${w.kind}/${w.name} `}scaled to 0
                                  </span>
                                  {actions && <ScaleUp w={w} notify={actions.notify} onDone={actions.onChanged} />}
                                </span>
                              ))}
                            </td>
                          </tr>
                          {appOpen &&
                            a.pods.map((p) => (
                              <PodRow
                                key={`${p.namespace}/${p.name}`}
                                p={p}
                                mixed={a.versions.length > 1}
                                forward={forwards.get(`${p.namespace}/${p.app}`)}
                                notify={notify}
                                compact={compact}
                                selected={selected?.ns === p.namespace && selected?.name === p.name}
                                onSelect={onSelect}
                              />
                            ))}
                        </Fragment>
                      )
                    })}
                </Fragment>
              )
            })}
          </tbody>
        </table>
      </div>
    </section>
  )
}

const LABEL: Record<Health, string> = { ok: 'healthy', warn: 'pending / not ready', bad: 'failing', idle: 'completed' }

function PodRow({
  p,
  mixed,
  forward,
  notify,
  compact,
  selected,
  onSelect,
}: {
  p: PodSummary
  mixed: boolean
  forward: { f: PortForward; up: boolean } | undefined
  notify: Notify
  compact: boolean
  selected: boolean
  onSelect: (p: PodSummary) => void
}) {
  const h = podHealth(p)
  return (
    <tr className={`pod-row ${selected ? 'selected' : ''}`} onClick={() => onSelect(p)}>
      <td />
      <td className="mono name">{p.name}</td>
      <td>
        {p.version ? (
          <span className={`tag version ${mixed ? 'mixed' : ''}`} title={`Version ${p.version}`}>
            {p.version}
          </span>
        ) : (
          <span className="muted">—</span>
        )}
      </td>
      <td className="mono">
        {p.readyContainers}/{p.totalContainers}
      </td>
      <td>
        <span className={`badge ${h}`}>
          <span className={`dot small ${h}`} />
          {p.status}
        </span>
      </td>
      <td className={`mono ${p.restarts ? 'warn-text' : ''}`}>{p.restarts}</td>
      {!compact && (
        <td>
          <ContainerChips p={p} />
        </td>
      )}
      {!compact && <td className="muted nowrap">{p.node ?? '—'}</td>}
      {!compact && <td className="mono muted">{p.podIp ?? '—'}</td>}
      {!compact && (
        <td className="mono" onClick={(e) => e.stopPropagation()}>
          {forward && <ForwardCell {...forward} notify={notify} />}
        </td>
      )}
      <td className="mono muted">{age(p.createdAt)}</td>
    </tr>
  )
}

function buildGroups(pods: PodSummary[], scaledDown: ScaledDown[], sort: { key: SortKey; dir: 1 | -1 }): NsGroup[] {
  const val = (p: PodSummary): string | number => {
    switch (sort.key) {
      case 'restarts':
        return p.restarts
      case 'age':
        return -new Date(p.createdAt).getTime()
      case 'status':
        return p.status
      case 'node':
        return p.node ?? ''
      case 'version':
        return p.version ?? ''
      default:
        return p.name
    }
  }
  const cmp = (a: PodSummary, b: PodSummary) => {
    const x = val(a)
    const y = val(b)
    return (x < y ? -1 : x > y ? 1 : 0) * sort.dir || a.name.localeCompare(b.name)
  }

  // Companion workloads (<app>-…-agent, such as hawkeye-pgaas-agent) are listed under their app.
  const fold = companions([...pods.map((p) => `${p.namespace}/${p.app}`), ...scaledDown.map((w) => `${w.namespace}/${w.app}`)])
  const appOf = (ns: string, app: string) => {
    const base = fold.get(`${ns}/${app}`)?.base
    return base ? base.slice(ns.length + 1) : app
  }
  const helper = (p: PodSummary) => fold.has(`${p.namespace}/${p.app}`)
  const byNs = new Map<string, Map<string, PodSummary[]>>()
  for (const p of pods) {
    const apps = byNs.get(p.namespace) ?? new Map<string, PodSummary[]>()
    byNs.set(p.namespace, apps)
    const app = appOf(p.namespace, p.app)
    const list = apps.get(app) ?? []
    apps.set(app, list)
    list.push(p)
  }
  // Apps at 0 replicas have no pods: make sure their namespace and app exist (with an empty pod list).
  const scaledBy = new Map<string, ScaledDown[]>()
  for (const w of scaledDown) {
    const apps = byNs.get(w.namespace) ?? new Map<string, PodSummary[]>()
    byNs.set(w.namespace, apps)
    const app = appOf(w.namespace, w.app)
    if (!apps.has(app)) apps.set(app, [])
    const k = `${w.namespace}/${app}`
    scaledBy.set(k, [...(scaledBy.get(k) ?? []), w])
  }

  return [...byNs.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([ns, apps]) => {
      const counts: Record<Health, number> = { ok: 0, warn: 0, bad: 0, idle: 0 }
      let total = 0
      let restarts = 0
      const appGroups: AppGroup[] = [...apps.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([app, list]) => {
          let health: Health = 'idle'
          let ready = 0
          let containers = 0
          let r = 0
          for (const p of list) {
            const h = podHealth(p)
            counts[h]++
            if (SEVERITY[h] > SEVERITY[health]) health = h
            ready += p.readyContainers
            containers += p.totalContainers
            r += p.restarts
          }
          total += list.length
          restarts += r
          const workloads = [...new Set(list.map((p) => (p.workloadKind === 'Static' ? 'Static pod' : p.workloadName === app ? p.workloadKind : `${p.workloadKind}/${p.workloadName}`)))]
          const scaled = scaledBy.get(`${ns}/${app}`) ?? []
          if (list.length === 0) workloads.push(...[...new Set(scaled.map((w) => (w.name === app ? w.kind : `${w.kind}/${w.name}`)))])
          return { key: `app:${ns}/${app}`, app, workloads, pods: [...list].sort((x, y) => Number(helper(x)) - Number(helper(y)) || cmp(x, y)), scaled, health, ready, total: containers, restarts: r, versions: versionsOf(list.some((p) => !helper(p)) ? list.filter((p) => !helper(p)) : list) }
        })
      return { ns, apps: appGroups, pods: total, restarts, counts }
    })
}

/** A pod's containers as chips: ready, waiting or done (init), with image, state and restarts on hover. */
export function ContainerChips({ p }: { p: PodSummary }) {
  return (
    <div className="chips">
      {p.containers.map((c) => (
        <span
          key={c.name}
          className={`chip ${c.init ? 'init' : ''} ${c.ready ? 'ok' : c.state === 'terminated' && c.init ? 'idle' : 'warn'}`}
          title={`${c.init ? 'init: ' : c.sidecar ? 'sidecar: ' : ''}${c.name}\n${c.image}\n${c.state}${c.reason ? ` (${c.reason})` : ''}\nrestarts: ${c.restarts}`}
        >
          {c.name}
        </span>
      ))}
    </div>
  )
}

/** Forwarding: the local port, a link to open it. Not: "copy" puts the kubectl port-forward command on the clipboard. */
export function ForwardCell({ f, up, notify }: { f: PortForward; up: boolean; notify: Notify }) {
  const cmd = `kubectl -n ${f.namespace} port-forward svc/${f.service} ${f.localPort}:${f.port}`
  if (up)
    return (
      <a className="fwd up" href={`http://localhost:${f.localPort}`} target="_blank" rel="noreferrer" title={`Forwarding: open http://localhost:${f.localPort}`}>
        <span className="dot small ok" />:{f.localPort}
      </a>
    )
  return (
    <button
      className="fwd off"
      title={`Not forwarding. Click to copy:\n${cmd}`}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(cmd)
          notify(`Copied: ${cmd}`)
        } catch {
          notify(`Copy failed. Run: ${cmd}`, 'bad')
        }
      }}
    >
      <span className="dot small none" />:{f.localPort} <span className="fwd-copy">copy</span>
    </button>
  )
}
