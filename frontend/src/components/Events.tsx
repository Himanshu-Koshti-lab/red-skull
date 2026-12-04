import { age, api } from '../api'
import { usePoll } from '../hooks'

export default function Events({ namespace, pod }: { namespace: string; pod: string }) {
  const { data, error, loading } = usePoll(() => api.events(namespace, pod), [namespace, pod], 10000)
  if (error) return <div className="banner bad">{error}</div>
  if (loading && !data) return <div className="empty">Loading events…</div>
  if (!data?.length)
    return <div className="empty">No events. Kubernetes keeps events for about an hour by default.</div>
  return (
    <table className="small-table events">
      <thead>
        <tr>
          <th>Type</th>
          <th>Reason</th>
          <th>Message</th>
          <th>Count</th>
          <th>Last seen</th>
          <th>Source</th>
        </tr>
      </thead>
      <tbody>
        {data.map((e, i) => (
          <tr key={i}>
            <td>
              <span className={`badge ${e.type === 'Warning' ? 'bad' : 'ok'}`}>{e.type}</span>
            </td>
            <td className="strong">{e.reason}</td>
            <td className="break">{e.message}</td>
            <td className="mono">{e.count}</td>
            <td className="mono muted">{age(e.lastSeen)}</td>
            <td className="muted">{e.source ?? '—'}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}
