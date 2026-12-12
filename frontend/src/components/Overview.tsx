import { age, type PodDetail } from '../api'

export default function Overview({ pod }: { pod: PodDetail }) {
  const s = pod.summary
  return (
    <div className="overview">
      <div className="kv-grid">
        <KV k="Namespace" v={s.namespace} />
        <KV k="Phase" v={s.phase} />
        <KV k="Node" v={s.node} />
        <KV k="Pod IP" v={s.podIp} mono />
        <KV k="Host IP" v={pod.hostIp} mono />
        <KV k="Age" v={`${age(s.createdAt)}  (${new Date(s.createdAt).toLocaleString()})`} />
        <KV k="QoS class" v={pod.qosClass} />
        <KV k="Service account" v={pod.serviceAccount} />
        <KV k="Restart policy" v={pod.restartPolicy} />
        <KV k="Controlled by" v={pod.owners.join(', ') || '—'} />
      </div>

      <h3>Containers</h3>
      <div className="containers">
        {pod.containers.map((c) => (
          <div key={c.name} className={`container-card ${c.ready ? 'ok' : c.state === 'terminated' && c.init ? 'idle' : 'warn'}`}>
            <div className="container-head">
              <span className="mono strong">{c.name}</span>
              {c.init && <span className="tag">init</span>}
              {c.sidecar && <span className="tag">sidecar</span>}
              <span className={`badge ${c.state === 'running' ? (c.ready ? 'ok' : 'warn') : c.state === 'terminated' && c.init ? 'idle' : 'warn'}`}>
                {c.state}
                {c.reason ? `: ${c.reason}` : ''}
              </span>
              <span className={`muted ${c.restarts ? 'warn-text' : ''}`}>restarts {c.restarts}</span>
            </div>
            <div className="mono small break">{c.image}</div>
            {c.message && <div className="small bad-text">{c.message}</div>}
            <div className="kv-grid compact">
              {c.startedAt && <KV k="Started" v={`${age(c.startedAt)} ago`} />}
              {c.lastState && (
                <KV
                  k="Last state"
                  v={`${c.lastState}${c.lastReason ? ` (${c.lastReason})` : ''}${c.lastExitCode != null ? `, exit ${c.lastExitCode}` : ''}${c.lastFinishedAt ? `, ${age(c.lastFinishedAt)} ago` : ''}`}
                />
              )}
              {c.ports.length > 0 && (
                <KV k="Ports" v={c.ports.map((p) => `${p.name ? `${p.name}:` : ''}${p.containerPort}/${p.protocol}`).join(', ')} mono />
              )}
              {Object.keys(c.requests).length > 0 && <KV k="Requests" v={fmt(c.requests)} mono />}
              {Object.keys(c.limits).length > 0 && <KV k="Limits" v={fmt(c.limits)} mono />}
              {c.command.length > 0 && <KV k="Command" v={c.command.join(' ')} mono />}
              {c.args.length > 0 && <KV k="Args" v={c.args.join(' ')} mono />}
            </div>
          </div>
        ))}
      </div>

      <h3>Conditions</h3>
      <table className="small-table">
        <thead>
          <tr>
            <th>Type</th>
            <th>Status</th>
            <th>Reason</th>
            <th>Since</th>
          </tr>
        </thead>
        <tbody>
          {pod.conditions.map((c) => (
            <tr key={c.type}>
              <td>{c.type}</td>
              <td className={c.status === 'True' ? 'ok-text' : 'warn-text'}>{c.status}</td>
              <td className="muted" title={c.message ?? ''}>
                {c.reason ?? '—'}
              </td>
              <td className="muted mono">{age(c.lastTransition)}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <Labels title="Labels" map={pod.labels} />
      <Labels title="Annotations" map={pod.annotations} />
    </div>
  )
}

function KV({ k, v, mono }: { k: string; v: string | null | undefined; mono?: boolean }) {
  return (
    <>
      <div className="k">{k}</div>
      <div className={`v ${mono ? 'mono' : ''}`}>{v || '—'}</div>
    </>
  )
}

function Labels({ title, map }: { title: string; map: Record<string, string> }) {
  const entries = Object.entries(map)
  if (!entries.length) return null
  return (
    <>
      <h3>{title}</h3>
      <div className="labels">
        {entries.map(([k, v]) => (
          <span key={k} className="label mono" title={`${k}=${v}`}>
            <span className="muted">{k}=</span>
            {v.length > 80 ? `${v.slice(0, 80)}…` : v}
          </span>
        ))}
      </div>
    </>
  )
}

const fmt = (m: Record<string, string>) =>
  Object.entries(m)
    .map(([k, v]) => `${k}: ${v}`)
    .join(', ')
