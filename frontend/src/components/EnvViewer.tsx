import { useMemo, useState } from 'react'
import { api, type ClusterInfo, type EnvVar } from '../api'
import { usePoll } from '../hooks'

interface Props {
  namespace: string
  pod: string
  container: string
  running: boolean
  cluster: ClusterInfo | null
}

const SOURCE_LABEL: Record<EnvVar['source'], string> = {
  literal: 'value',
  configMap: 'configmap',
  secret: 'secret',
  field: 'field',
  resource: 'resource',
  runtime: 'runtime',
  unknown: '?',
}

export default function EnvViewer({ namespace, pod, container, running, cluster }: Props) {
  const [mode, setMode] = useState<'spec' | 'runtime'>('spec')
  const [reveal, setReveal] = useState(false)
  const [filter, setFilter] = useState('')
  const [copied, setCopied] = useState<string | null>(null)

  const { data, error, loading, refresh } = usePoll(
    () => api.env(namespace, pod, container, mode, reveal),
    [namespace, pod, container, mode, reveal],
  )

  const vars = useMemo(() => {
    const q = filter.toLowerCase()
    const list = data?.vars ?? []
    return q ? list.filter((v) => v.name.toLowerCase().includes(q) || (v.value ?? '').toLowerCase().includes(q)) : list
  }, [data, filter])

  const copy = async (key: string, text: string) => {
    await navigator.clipboard.writeText(text)
    setCopied(key)
    setTimeout(() => setCopied((c) => (c === key ? null : c)), 1200)
  }

  const asDotenv = () =>
    (data?.vars ?? [])
      .filter((v) => !v.masked)
      .map((v) => `${v.name}=${JSON.stringify(v.value ?? '')}`)
      .join('\n')

  const secretCount = (data?.vars ?? []).filter((v) => v.source === 'secret').length

  return (
    <div className="env">
      <div className="log-toolbar">
        <div className="segmented">
          <button className={mode === 'spec' ? 'active' : ''} onClick={() => setMode('spec')} title="Variables declared in the pod spec (env + envFrom), with references resolved">
            Declared (spec)
          </button>
          <button
            className={mode === 'runtime' ? 'active' : ''}
            onClick={() => setMode('runtime')}
            disabled={!running || cluster?.allowExec === false}
            title={
              cluster?.allowExec === false
                ? 'Disabled on the server'
                : running
                  ? 'Runs `env` inside the container: what the process actually sees'
                  : 'Container is not running'
            }
          >
            Runtime (exec env)
          </button>
        </div>
        <input className="search small" placeholder="Filter variables…" value={filter} onChange={(e) => setFilter(e.target.value)} />
        <span className="spacer" />
        {cluster?.allowSecretReveal !== false && (
          <label className="toggle" title="Decode values that come from Kubernetes Secrets">
            <input type="checkbox" checked={reveal} onChange={(e) => setReveal(e.target.checked)} />
            reveal secrets{secretCount ? ` (${secretCount})` : ''}
          </label>
        )}
        <button onClick={() => copy('__all', asDotenv())} disabled={!data?.vars.length}>
          {copied === '__all' ? 'Copied!' : 'Copy as .env'}
        </button>
        <button onClick={refresh}>Reload</button>
      </div>

      {data?.warnings.map((w) => (
        <div key={w} className="banner warn">
          {w}
        </div>
      ))}
      {error && <div className="banner bad">{error}</div>}
      {loading && !data && <div className="empty">Loading environment…</div>}
      {data && vars.length === 0 && <div className="empty">{filter ? 'No variables match.' : 'No environment variables.'}</div>}

      {vars.length > 0 && (
        <table className="small-table env-table">
          <thead>
            <tr>
              <th>Name</th>
              <th>Value</th>
              <th>Source</th>
              <th style={{ width: 60 }} />
            </tr>
          </thead>
          <tbody>
            {vars.map((v) => (
              <tr key={v.name}>
                <td className="mono strong">{v.name}</td>
                <td className={`mono break ${v.masked ? 'muted' : ''}`}>{v.value ?? <span className="muted">(unresolved)</span>}</td>
                <td>
                  <span className={`src src-${v.source}`}>{SOURCE_LABEL[v.source]}</span>
                  {v.ref && <span className="muted small mono"> {v.ref}</span>}
                </td>
                <td>
                  {!v.masked && v.value != null && (
                    <button className="tiny" onClick={() => copy(v.name, v.value ?? '')}>
                      {copied === v.name ? '✓' : 'copy'}
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  )
}
