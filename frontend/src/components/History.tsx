import { useEffect, useState } from 'react'
import { age, api, type PodSummary, type Revision } from '../api'
import { Confirm, type Notify } from './Actions'

type Target = Pick<PodSummary, 'namespace' | 'workloadKind' | 'workloadName'>

/** How many revisions the grid shows: the live one and the three before it. */
const SHOWN = 4
const OPEN_KEY = 'redskull.history.open'

/** The version part of an image: `reg/pgaas:v1.11.1` → `v1.11.1`, a digest → its first 12 hex, no tag → `latest`. */
function tagOf(image: string): string {
  const at = image.indexOf('@')
  if (at >= 0) return image.slice(at + 1).replace(/^sha256:/, '').slice(0, 12)
  const slash = image.lastIndexOf('/')
  const colon = image.lastIndexOf(':')
  return colon > slash ? image.slice(colon + 1) : 'latest'
}

const versions = (r: Revision | undefined) => (r?.images.length ? r.images.map(tagOf).join(', ') : '—')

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
  // Collapsed by default; the choice is remembered for every app.
  const [open, setOpen] = useState(() => localStorage.getItem(OPEN_KEY) === '1')
  const toggle = () => {
    localStorage.setItem(OPEN_KEY, open ? '0' : '1')
    setOpen(!open)
  }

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
  const shown = revisions?.slice(0, SHOWN) ?? []
  const older = (revisions?.length ?? 0) - shown.length
  return (
    <div className="dm-section">
      <button type="button" className="dm-hist-toggle" onClick={toggle} aria-expanded={open}>
        <span className={`dm-caret ${open ? 'open' : ''}`}>▸</span>
        <h4>History {revisions && <span className="muted">{revisions.length}</span>}</h4>
        {!open && current && <span className="dm-hist-live">● {versions(current)}</span>}
      </button>
      {open && error && <p className="bad-text dm-note">{error}</p>}
      {open && revisions && revisions.length === 0 && <p className="muted dm-note">No revisions recorded.</p>}
      {open && shown.length > 0 && (
        <ol className="dm-history">
          {shown.map((r) => (
            <li key={r.replicaSet} className={r.current ? 'current' : ''}>
              <div className="dm-rev-top">
                <span className="dm-rev">#{r.revision}</span>
                {r.current ? <span className="dm-rev-live" title="The revision running now">● live</span> : <span className="muted small">{age(r.created)}</span>}
              </div>
              <div className="dm-rev-image" title={r.images.join('\n')}>{versions(r)}</div>
              <div className="muted small dm-rev-cause" title={r.cause ?? undefined}>
                {r.cause ?? 'no change cause'}
                {r.current && ` · ${age(r.created)}`}
              </div>
              {!r.current && actions && (
                <button type="button" className="dm-rev-undo" onClick={() => setUndo(r)} title={`Roll back to revision ${r.revision}`}>
                  ↶ Roll back
                </button>
              )}
            </li>
          ))}
        </ol>
      )}
      {open && older > 0 && <p className="muted small dm-note">{older} older revision{older === 1 ? '' : 's'} not shown.</p>}
      {undo && actions && (
        <Confirm
          title={`Roll ${name} back to revision ${undo.revision}?`}
          confirmLabel={`Roll back to #${undo.revision}`}
          onClose={() => setUndo(null)}
          onConfirm={async () => {
            await api.rollback(namespace, kind, name, undo.revision)
            actions.notify(`Rolling ${namespace}/${name} back to revision ${undo.revision} (${versions(undo)}).`)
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
            <dd className="mono" title={current?.images.join('\n')}>{versions(current)}</dd>
            <dt>After</dt>
            <dd className="mono" title={undo.images.join('\n')}>{versions(undo)}</dd>
          </dl>
        </Confirm>
      )}
    </div>
  )
}
