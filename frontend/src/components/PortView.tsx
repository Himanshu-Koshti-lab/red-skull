import { Fragment, useEffect, useMemo, useState } from 'react'
import type { PortEntry, ServicePort } from '../api'
import type { Notify } from './Actions'

interface Props {
  entries: PortEntry[] | null
  loading: boolean
  error: string | null
  search: string
  /** Probe the local ports while the console is live. */
  live: boolean
  notify: Notify
}

type Probe = 'up' | 'down' | 'checking'

const SOURCE: Record<ServicePort['localPortSource'], string> = {
  annotation: 'From the Service annotation redskull.dev/local-port',
  config: 'From Red Skull’s redskull.local-ports setting',
  suggested: 'Suggested: the port itself, or 8000 + port below 1024. Set redskull.dev/local-port on the Service to fix it',
}

const command = (e: PortEntry, p: ServicePort) => `kubectl -n ${e.namespace} port-forward svc/${e.service} ${p.localPort}:${p.port}`

/**
 * Is anything answering on localhost:port? A no-cors request from this browser: it resolves on any HTTP answer and
 * fails when nothing listens. Non-HTTP ports (Postgres, Kafka) fail too, so they show as "no answer" even when up.
 */
async function probe(port: number): Promise<boolean> {
  if (String(port) === window.location.port && window.location.hostname === 'localhost') return true
  const ctl = new AbortController()
  const t = setTimeout(() => ctl.abort(), 1500)
  try {
    await fetch(`http://localhost:${port}/`, { mode: 'no-cors', cache: 'no-store', signal: ctl.signal })
    return true
  } catch {
    return false
  } finally {
    clearTimeout(t)
  }
}

/** Every Service port of the selected namespaces by app, with the port-forward command and whether it is up here. */
export default function PortView({ entries, loading, error, search, live, notify }: Props) {
  const q = search.trim().toLowerCase()
  const list = useMemo(
    () =>
      (entries ?? []).filter(
        (e) =>
          !q ||
          [e.namespace, e.app, e.service, e.type].some((s) => s.toLowerCase().includes(q)) ||
          e.ports.some((p) => [String(p.port), String(p.localPort), p.name ?? '', p.targetPort].some((s) => s.toLowerCase().includes(q))),
      ),
    [entries, q],
  )

  // Local ports to probe; several Services can suggest the same one, it is probed once.
  const portKey = [...new Set(list.flatMap((e) => e.ports.map((p) => p.localPort)))].sort((a, b) => a - b).join(',')
  const [probes, setProbes] = useState<Map<number, Probe>>(new Map())
  const [tick, setTick] = useState(0)
  useEffect(() => {
    if (!live) return
    const id = setInterval(() => setTick((t) => t + 1), 5000)
    return () => clearInterval(id)
  }, [live])
  useEffect(() => {
    let cancelled = false
    const ports = portKey ? portKey.split(',').map(Number) : []
    setProbes((m) => new Map(ports.map((p) => [p, m.get(p) ?? 'checking'])))
    for (const p of ports)
      probe(p).then((up) => {
        if (!cancelled) setProbes((m) => new Map(m).set(p, up ? 'up' : 'down'))
      })
    return () => {
      cancelled = true
    }
  }, [portKey, tick])

  const groups = useMemo(() => {
    const by = new Map<string, Map<string, PortEntry[]>>()
    for (const e of list) {
      const apps = by.get(e.namespace) ?? new Map<string, PortEntry[]>()
      by.set(e.namespace, apps)
      apps.set(e.app, [...(apps.get(e.app) ?? []), e])
    }
    return [...by.entries()].map(([ns, apps]) => ({ ns, apps: [...apps.entries()] }))
  }, [list])

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text)
      notify('Copied: ' + text)
    } catch {
      notify('Copy failed: select the command and copy it', 'bad')
    }
  }

  const up = [...probes.values()].filter((v) => v === 'up').length
  const cols = 8
  return (
    <section className="pod-list port-view card">
      <div className="list-head">
        <span className="muted small">
          {list.length} service{list.length === 1 ? '' : 's'} · {up} local port{up === 1 ? '' : 's'} answering
        </span>
        <span className="spacer" />
        <span className="muted small" title="Red Skull runs in the cluster, so it cannot open a forward on your machine: run the command in a terminal.">
          Run the command to forward a port to this machine
        </span>
      </div>
      {error && <div className="banner bad">Failed to load ports: {error}</div>}
      <div className="table-wrap">
        <table className="grouped ports">
          <thead>
            <tr>
              <th>App</th>
              <th>Service</th>
              <th>Port</th>
              <th>Pods</th>
              <th>Local</th>
              <th>Forward</th>
              <th>Command</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {loading && (
              <tr>
                <td colSpan={cols} className="empty">
                  Loading ports…
                </td>
              </tr>
            )}
            {!loading && list.length === 0 && !error && (
              <tr>
                <td colSpan={cols} className="empty">
                  No services match.
                </td>
              </tr>
            )}
            {groups.map((g) => (
              <Fragment key={g.ns}>
                {groups.length > 1 && (
                  <tr className="group-ns">
                    <td colSpan={cols}>
                      <span className="ns-name">{g.ns}</span>
                      <span className="muted small">
                        {g.apps.length} app{g.apps.length === 1 ? '' : 's'}
                      </span>
                    </td>
                  </tr>
                )}
                {g.apps.map(([app, svcs]) =>
                  svcs.flatMap((e, si) =>
                    e.ports.map((p, pi) => {
                      const first = si === 0 && pi === 0
                      const state = probes.get(p.localPort) ?? 'checking'
                      const cmd = command(e, p)
                      return (
                        <tr key={`${e.service}/${p.port}`} className={`port-row ${first ? 'first' : ''}`}>
                          <td>{first && <span className="app-name">{app}</span>}</td>
                          <td className="mono">
                            {pi === 0 && (
                              <>
                                {e.service}
                                {e.type !== 'ClusterIP' && <span className="tag">{e.type}</span>}
                              </>
                            )}
                          </td>
                          <td className="mono nowrap" title={`${p.protocol} ${p.port} → container ${p.targetPort}${p.nodePort ? ` · node port ${p.nodePort}` : ''}`}>
                            {p.port}
                            {p.targetPort !== String(p.port) && <span className="muted"> → {p.targetPort}</span>}
                            {p.name && p.name !== p.targetPort && <span className="tag port-name">{p.name}</span>}
                          </td>
                          <td className="mono">
                            {pi === 0 &&
                              (e.pods === 0 ? (
                                <span className="muted" title="The Service selects no pods">
                                  —
                                </span>
                              ) : (
                                <span className={e.ready < e.pods ? 'warn-text' : ''}>
                                  {e.ready}/{e.pods}
                                </span>
                              ))}
                          </td>
                          <td className={`mono ${p.localPortSource === 'suggested' ? 'muted' : ''}`} title={SOURCE[p.localPortSource]}>
                            {p.localPort}
                            {p.localPortSource === 'suggested' && <sup>?</sup>}
                          </td>
                          <td>
                            <span
                              className={`badge ${state === 'up' ? 'ok' : 'idle'}`}
                              title={
                                state === 'up'
                                  ? `Something answers on localhost:${p.localPort}`
                                  : `Nothing answered on localhost:${p.localPort} over HTTP. Non-HTTP ports (databases, Kafka) show this even when forwarded.`
                              }
                            >
                              <span className={`dot small ${state === 'up' ? 'ok' : 'idle'}`} />
                              {state === 'up' ? 'up' : state === 'checking' ? '…' : 'no answer'}
                            </span>
                          </td>
                          <td className="mono cmd" title={cmd}>
                            {cmd}
                          </td>
                          <td className="port-actions">
                            <button className="tiny" onClick={() => copy(cmd)} title="Copy the port-forward command">
                              Copy
                            </button>
                            {state === 'up' && (
                              <a className="tiny-link" href={`http://localhost:${p.localPort}`} target="_blank" rel="noreferrer" title={`Open http://localhost:${p.localPort}`}>
                                Open ↗
                              </a>
                            )}
                          </td>
                        </tr>
                      )
                    }),
                  ),
                )}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  )
}
