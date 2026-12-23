import { useEffect, useState } from 'react'
import { age, api, type PodSummary, type Revision } from '../api'
import { Confirm, type Notify } from './Actions'

type Target = Pick<PodSummary, 'namespace' | 'workloadKind' | 'workloadName'>

/**
 * A Deployment's rollout history in the app's side panel: every revision (ReplicaSet) with its image and who did
 * what, newest first. ADMINs can roll back to any earlier revision (like `kubectl rollout undo --to-revision`).
 */
export default function HistorySection({ target, refresh, actions }: {
  target: Target
  /** Changes when the app's pods change, so a rollout shows up without reopening the panel. */
  refresh: string
  actions: { notify: Notify; onChanged: () => void } | null
}) {
  const { namespace, workloadKind: kind, workloadName: name } = target
  const [revisions, setRevisions] = useState<Revision[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [undo, setUndo] = useState<Revision | null>(null)
  const [tick, setTick] = useState(0)

  useEffect(() => {
    let live = true
    api.history(namespace, kind, name).then(
      (r) => live && (setRevisions(r), setError(null)),
      (e: Error) => live && setError(e.message),
    )
    return () => {
      live = false
    }
  }, [namespace, kind, name, refresh, tick])

  if (kind !== 'Deployment') return null
  const current = revisions?.find((r) => r.current)
  return (
    <div className="dm-section">
      <h4>History {revisions && <span className="muted">{revisions.length}</span>}</h4>
      {error && <p className="bad-text dm-note">{error}</p>}
      {revisions && revisions.length === 0 && <p className="muted dm-note">No revisions recorded.</p>}
      <ol className="dm-history">
        {revisions?.map((r) => (
          <li key={r.replicaSet} className={r.current ? 'current' : ''}>
            <span className="dm-rev">#{r.revision}</span>
            <div className="dm-rev-body">
              <div className="dm-rev-image" title={r.images.join('\n')}>{r.images.join(', ') || '—'}</div>
              <div className="muted small">
                {r.cause ?? 'no change cause recorded'} · {age(r.created)}
                {r.replicas > 0 && ` · ${r.ready}/${r.replicas} ready`}
              </div>
            </div>
            {r.current ? (
              <span className="dm-rev-live" title="The revision running now">● live</span>
            ) : (
              actions && (
                <button type="button" className="dm-rev-undo" onClick={() => setUndo(r)} title={`Roll back to revision ${r.revision}`}>
                  ↶ Roll back
                </button>
              )
            )}
          </li>
        ))}
      </ol>
      {undo && actions && (
        <Confirm
          title={`Roll ${name} back to revision ${undo.revision}?`}
          confirmLabel={`Roll back to #${undo.revision}`}
          onClose={() => setUndo(null)}
          onConfirm={async () => {
            await api.rollback(namespace, kind, name, undo.revision)
            actions.notify(`Rolling ${namespace}/${name} back to revision ${undo.revision} (${undo.images.join(', ')}).`)
            setTick((t) => t + 1)
            actions.onChanged()
          }}
        >
          <p>
            Puts the pod template of revision <b>#{undo.revision}</b> back on <b>Deployment</b> <code>{namespace}/{name}</code>, like{' '}
            <code>kubectl rollout undo --to-revision={undo.revision}</code>. Its pods replace the current ones gradually, following the
            Deployment's update strategy, and it becomes the newest revision.
          </p>
          <dl className="dm-rev-diff small">
            <dt>Now</dt>
            <dd className="mono">{current?.images.join(', ') ?? '—'}</dd>
            <dt>After</dt>
            <dd className="mono">{undo.images.join(', ') || '—'}</dd>
          </dl>
        </Confirm>
      )}
    </div>
  )
}
