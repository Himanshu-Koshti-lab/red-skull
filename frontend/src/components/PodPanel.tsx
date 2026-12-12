import { useEffect, useMemo, useState } from 'react'
import { age, api, podHealth, type ClusterInfo } from '../api'
import { readQuery, usePoll, writeQuery } from '../hooks'
import Overview from './Overview'
import LogViewer from './LogViewer'
import EnvViewer from './EnvViewer'
import Events from './Events'
import { PodActions, type Notify } from './Actions'

type Tab = 'overview' | 'logs' | 'env' | 'events'
const TABS: { id: Tab; label: string }[] = [
  { id: 'overview', label: 'Overview' },
  { id: 'logs', label: 'Logs' },
  { id: 'env', label: 'Env' },
  { id: 'events', label: 'Events' },
]

interface Props {
  namespace: string
  name: string
  cluster: ClusterInfo | null
  onClose: () => void
  /** Show restart / scale / delete pod. */
  canAct: boolean
  notify: Notify
  onChanged: () => void
  /** Pods of the same workload (for "Restart all (N)"). */
  podCount?: number
}

export default function PodPanel({ namespace, name, cluster, onClose, canAct, notify, onChanged, podCount }: Props) {
  const [tab, setTab] = useState<Tab>(() => (TABS.some((t) => t.id === readQuery('tab')) ? (readQuery('tab') as Tab) : 'logs'))
  const [container, setContainer] = useState(() => readQuery('c'))
  const detail = usePoll(() => api.pod(namespace, name), [namespace, name], 5000)

  const containers = useMemo(() => detail.data?.containers ?? [], [detail.data])
  // Default to the first regular (non-init) container once the pod has loaded.
  useEffect(() => {
    if (!containers.length) return
    if (!containers.some((c) => c.name === container)) {
      setContainer((containers.find((c) => !c.init && !c.sidecar) ?? containers[0]).name)
    }
  }, [containers, container])

  useEffect(() => {
    writeQuery({ tab, c: container })
    return () => writeQuery({ tab: '', c: '' })
  }, [tab, container])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !(e.target instanceof HTMLInputElement)) onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const s = detail.data?.summary
  const current = containers.find((c) => c.name === container)

  return (
    <section className="panel card">
      <div className="panel-head">
        <div className="panel-title">
          <div className="panel-name">
            {s && <span className={`dot ${podHealth(s)}`} />}
            <span className="mono">{name}</span>
            {s && (
              <span className={`badge ${podHealth(s)}`}>
                <span className={`dot small ${podHealth(s)}`} />
                {s.status}
              </span>
            )}
          </div>
          <div className="panel-sub">
            <span>
              <b>ns</b> {namespace}
            </span>
            {s?.app && (
              <span>
                <b>app</b> {s.app}
              </span>
            )}
            {s?.node && (
              <span>
                <b>node</b> {s.node}
              </span>
            )}
            {s && (
              <span>
                <b>age</b> {age(s.createdAt)}
              </span>
            )}
          </div>
        </div>
        {canAct && s && <PodActions pod={s} podCount={podCount} notify={notify} onDone={onChanged} onDeleted={onClose} compact />}
        <button className="icon close" onClick={onClose} title="Close (Esc)">
          ✕
        </button>
      </div>

      {detail.error && !detail.data && <div className="banner bad">{detail.error}</div>}
      {detail.error && detail.data && <div className="banner warn">Pod may have been deleted: {detail.error}</div>}

      <div className="panel-bar">
        <nav className="tabs">
          {TABS.map((t) => (
            <button key={t.id} className={tab === t.id ? 'active' : ''} onClick={() => setTab(t.id)}>
              {t.label}
            </button>
          ))}
        </nav>
        {containers.length > 0 && tab !== 'overview' && tab !== 'events' && (
          <div className="container-pick">
            <span className="muted">container</span>
            {containers.map((c) => (
              <button
                key={c.name}
                className={`chip-btn ${c.name === container ? 'active' : ''}`}
                onClick={() => setContainer(c.name)}
                title={`${c.image} — ${c.state}${c.reason ? ` (${c.reason})` : ''}`}
              >
                <span className={`dot small ${c.ready ? 'ok' : c.state === 'terminated' && c.init ? 'idle' : 'warn'}`} />
                {c.init && <span className="tag">init</span>}
                {c.sidecar && <span className="tag">sidecar</span>}
                {c.name}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="panel-body">
        {!detail.data && detail.loading && <div className="empty">Loading pod…</div>}
        {detail.data && tab === 'overview' && <Overview pod={detail.data} />}
        {detail.data && tab === 'logs' && current && (
          <LogViewer
            key={container}
            namespace={namespace}
            pod={name}
            container={container}
            running={current.state === 'running'}
            hasPrevious={current.restarts > 0 || current.lastState === 'terminated'}
          />
        )}
        {detail.data && tab === 'env' && current && (
          <EnvViewer
            key={container}
            namespace={namespace}
            pod={name}
            container={container}
            running={current.state === 'running'}
            cluster={cluster}
          />
        )}
        {detail.data && tab === 'events' && <Events namespace={namespace} pod={name} />}
      </div>
    </section>
  )
}
