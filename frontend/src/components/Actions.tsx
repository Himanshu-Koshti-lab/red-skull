import { useEffect, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { RESTARTABLE, SCALABLE } from '../workloads'
import { api, type PauseState, type PodSummary, type ScaledDown, type WorkloadInfo } from '../api'

/*
 * Write actions: restart one pod, restart all (rollout restart), scale, delete pod. Shown only to ADMINs while the server allows actions
 * (ClusterInfo.allowActions). Every action asks for confirmation first; the server checks again and audits it.
 */

const MAX_REPLICAS = 50

export type Notify = (message: string, tone?: 'ok' | 'bad') => void

type Target = Pick<PodSummary, 'namespace' | 'name' | 'workloadKind' | 'workloadName'>

type Action = 'restart-pod' | 'restart' | 'scale' | 'delete'

/**
 * The buttons for one pod and its workload:
 * - Restart pod: only this pod (deleted, its controller creates a fresh one; the others keep running).
 * - Restart all: rollout restart of the workload, every pod replaced.
 * - Scale: the workload's replicas.
 * - Delete pod: only for pods nothing would recreate (for the others it is the same as Restart pod).
 * `podCount`: the workload's pods, to say how many Restart all replaces. `onDeleted` runs once the pod is gone.
 */
export function PodActions({
  pod,
  show = ['restart-pod', 'restart', 'scale', 'delete'],
  podCount,
  onDone,
  onDeleted,
  notify,
  compact,
}: {
  pod: Target
  show?: Action[]
  podCount?: number
  onDone: () => void
  onDeleted?: () => void
  notify: Notify
  compact?: boolean
}) {
  const [open, setOpen] = useState<Action | null>(null)
  const kind = pod.workloadKind
  // workloadKind 'Pod' = no owner, 'Static' = the kubelet's; any other owner (operators included) recreates it.
  const controlled = kind !== 'Pod' && kind !== 'Static'
  const canRestartPod = show.includes('restart-pod') && controlled
  const canRestart = show.includes('restart') && RESTARTABLE.includes(kind)
  const canScale = show.includes('scale') && SCALABLE.includes(kind)
  const canDelete = show.includes('delete') && !controlled
  if (!canRestartPod && !canRestart && !canScale && !canDelete) return null
  const all = podCount ? `all ${podCount} pod${podCount === 1 ? '' : 's'}` : 'every pod'

  return (
    <div className={`actions ${compact ? 'compact' : ''}`}>
      {canRestartPod && (
        <button onClick={() => setOpen('restart-pod')} title={`Restart only ${pod.name}; the other pods keep running`}>
          ↻ Restart pod
        </button>
      )}
      {canRestart && (
        <button onClick={() => setOpen('restart')} title={`Rollout restart of ${kind} ${pod.workloadName}: replaces ${all}`}>
          ⟳ Restart all{podCount ? ` (${podCount})` : ''}
        </button>
      )}
      {canScale && (
        <button onClick={() => setOpen('scale')} title={`Change the replicas of ${kind} ${pod.workloadName}`}>
          ⇅ Scale
        </button>
      )}
      {canDelete && (
        <button className="danger" onClick={() => setOpen('delete')} title={`Delete pod ${pod.name}`}>
          🗑 Delete pod
        </button>
      )}

      {open === 'restart-pod' && (
        <Confirm
          title={`Restart pod ${pod.name}?`}
          confirmLabel="Restart pod"
          onClose={() => setOpen(null)}
          onConfirm={async () => {
            await api.restartPod(pod.namespace, pod.name)
            notify(`Restarting pod ${pod.namespace}/${pod.name}: ${kind} ${pod.workloadName} is creating a fresh one.`)
            onDone()
            onDeleted?.()
          }}
        >
          <p>
            Only this pod: it is stopped and its <b>{kind}</b> <code>{pod.workloadName}</code> creates a fresh one in its
            place (with a new name). {podCount === 2 ? 'The other pod keeps running.' : podCount && podCount > 2 ? `The other ${podCount - 1} keep running.` : ''}
          </p>
          {podCount === 1 && <p className="warn-text">It is the only pod of {pod.workloadName}: the app is down until the new one is ready.</p>}
        </Confirm>
      )}

      {open === 'restart' && (
        <Confirm
          title={`Restart all pods of ${pod.workloadName}?`}
          confirmLabel={`Restart ${all}`}
          onClose={() => setOpen(null)}
          onConfirm={async () => {
            await api.restart(pod.namespace, kind, pod.workloadName)
            notify(`Restarting ${all} of ${kind} ${pod.namespace}/${pod.workloadName}, one by one.`)
            onDone()
          }}
        >
          <p>
            Replaces <b>{all}</b> of <b>{kind}</b> <code>{pod.namespace}/{pod.workloadName}</code> with fresh ones, like{' '}
            <code>kubectl rollout restart</code>, gradually, following the {kind}'s update strategy.
          </p>
          {canRestartPod && (
            <p className="muted small">
              To restart only <code>{pod.name}</code>, use <b>Restart pod</b> instead.
            </p>
          )}
        </Confirm>
      )}

      {open === 'scale' && <ScaleDialog pod={pod} onClose={() => setOpen(null)} onDone={onDone} notify={notify} />}

      {open === 'delete' && (
        <Confirm
          title={`Delete pod ${pod.name}?`}
          confirmLabel="Delete pod"
          danger
          requireText={kind === 'Static' ? undefined : pod.name}
          onClose={() => setOpen(null)}
          onConfirm={async () => {
            await api.deletePod(pod.namespace, pod.name)
            notify(`Deleted pod ${pod.namespace}/${pod.name}.`)
            onDone()
            onDeleted?.()
          }}
        >
          {kind === 'Static' ? (
            <p>
              A <b>static pod</b>: the node's kubelet recreates it from its manifest file. Deleting it here only
              removes the API's copy for a moment.
            </p>
          ) : (
            <p className="warn-text">
              This pod has <b>no controller</b>: it will <b>not</b> come back.
            </p>
          )}
        </Confirm>
      )}
    </div>
  )
}

/** A confirmation dialog. `requireText`: the user must type it to enable the button (for unrecoverable actions). */
export function Confirm({
  title,
  children,
  confirmLabel,
  danger,
  requireText,
  onConfirm,
  onClose,
}: {
  title: string
  children: ReactNode
  confirmLabel: string
  danger?: boolean
  requireText?: string
  onConfirm: () => Promise<void>
  onClose: () => void
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [typed, setTyped] = useState('')

  // Capture phase + stopImmediatePropagation: Esc closes only this dialog, not the pod panel behind it
  // (which closes on Esc too).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.stopImmediatePropagation()
      if (!busy) onClose()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [busy, onClose])

  const go = async () => {
    setBusy(true)
    setError(null)
    try {
      await onConfirm()
      onClose()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  // Portal to <body>: opened from the graph's info panel, the dialog would otherwise be clipped by the graph and
  // pick up the panel's button styles.
  return createPortal(
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && !busy && onClose()} onPointerDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()}>
      <div className="modal card action-modal" role="dialog" aria-label={title}>
        <div className="modal-head">
          <div className="modal-title">{title}</div>
          <button type="button" className="icon" onClick={onClose} disabled={busy} title="Close (Esc)">
            ✕
          </button>
        </div>
        <div className="action-body">{children}</div>
        {requireText && (
          <label className="field">
            <span>
              Type <code>{requireText}</code> to confirm
            </span>
            <input value={typed} onChange={(e) => setTyped(e.target.value)} autoFocus spellCheck={false} />
          </label>
        )}
        {error && <div className="banner bad">{error}</div>}
        <div className="modal-actions">
          <button type="button" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button
            className={danger ? 'danger-solid' : 'primary'}
            onClick={go}
            disabled={busy || (!!requireText && typed !== requireText)}
            autoFocus={!requireText}
          >
            {busy ? 'Working…' : confirmLabel}
          </button>
        </div>
        <div className="muted small">Recorded in the audit log with your user name.</div>
      </div>
    </div>,
    document.body,
  )
}

function ScaleDialog({ pod, onClose, onDone, notify }: { pod: Target; onClose: () => void; onDone: () => void; notify: Notify }) {
  const [info, setInfo] = useState<WorkloadInfo | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [n, setN] = useState<number | null>(null)

  useEffect(() => {
    let live = true
    api
      .workload(pod.namespace, pod.workloadKind, pod.workloadName)
      .then((w) => {
        if (!live) return
        setInfo(w)
        setN(w.replicas ?? 0)
      })
      .catch((e) => live && setLoadError(e instanceof Error ? e.message : String(e)))
    return () => {
      live = false
    }
  }, [pod.namespace, pod.workloadKind, pod.workloadName])

  const current = info?.replicas ?? 0
  const value = n ?? 0
  const valid = Number.isInteger(value) && value >= 0 && value <= MAX_REPLICAS

  return (
    <Confirm
      title={`Scale ${pod.workloadName}`}
      confirmLabel={n === null ? 'Scale' : `Scale to ${value}`}
      danger={value === 0}
      requireText={value === 0 && current > 0 ? pod.workloadName : undefined}
      onClose={onClose}
      onConfirm={async () => {
        if (!valid) throw new Error(`Replicas must be between 0 and ${MAX_REPLICAS}.`)
        if (value === current) throw new Error(`${pod.workloadName} already has ${current} replicas.`)
        await api.scale(pod.namespace, pod.workloadKind, pod.workloadName, value)
        notify(`Scaled ${pod.workloadKind} ${pod.namespace}/${pod.workloadName} from ${current} to ${value} replicas.`)
        onDone()
      }}
    >
      {loadError && <div className="banner bad">{loadError}</div>}
      {!info && !loadError && <div className="muted">Loading…</div>}
      {info && (
        <>
          <p>
            <b>{info.kind}</b> <code>{info.namespace}/{info.name}</code>: {current} desired · {info.ready} ready ·{' '}
            {info.available} available
          </p>
          <div className="scale-row">
            <button onClick={() => setN(Math.max(0, value - 1))} disabled={value <= 0} aria-label="One fewer">
              −
            </button>
            <input
              type="number"
              min={0}
              max={MAX_REPLICAS}
              value={n ?? ''}
              onChange={(e) => setN(e.target.value === '' ? null : Number(e.target.value))}
              aria-label="Replicas"
            />
            <button onClick={() => setN(Math.min(MAX_REPLICAS, value + 1))} disabled={value >= MAX_REPLICAS} aria-label="One more">
              +
            </button>
            <span className="muted small">
              {value === current ? 'no change' : `${current} → ${value}`} (0–{MAX_REPLICAS})
            </span>
          </div>
          {value === 0 && current > 0 && <p className="warn-text">Scaling to 0 stops every pod of {info.name}: it goes offline.</p>}
          {info.kind === 'ReplicaSet' && (
            <p className="muted small">A ReplicaSet owned by a Deployment is reset by it; scale the Deployment instead.</p>
          )}
        </>
      )}
    </Confirm>
  )
}

/**
 * − N + for a workload's replicas, one step at a time, each step confirmed (scaling to 0 asks to type the name).
 * `refresh`: anything that changes when the pods do (their count), to re-read the desired replicas.
 */
export function ScaleStepper({ target, refresh, notify, onDone, bare, children }: { target: Pick<PodSummary, 'namespace' | 'workloadKind' | 'workloadName'>; refresh: unknown; notify: Notify; onDone: () => void; /** Only − and +, around `children` when given (the count is shown by the caller). */ bare?: boolean; children?: ReactNode }) {
  const [info, setInfo] = useState<WorkloadInfo | null>(null)
  const [to, setTo] = useState<number | null>(null)
  const [tick, setTick] = useState(0)
  const { namespace, workloadKind: kind, workloadName: name } = target
  const scalable = SCALABLE.includes(kind)
  useEffect(() => {
    if (!scalable) return
    let live = true
    api.workload(namespace, kind, name).then((w) => live && setInfo(w)).catch(() => live && setInfo(null))
    return () => {
      live = false
    }
  }, [namespace, kind, name, scalable, tick, refresh])
  if (!scalable) return <>{children ?? null}</>
  const n = info?.replicas ?? null
  return (
    <span className={`stepper ${bare ? 'bare' : ''}`} title={`Replicas of ${kind} ${name}: ${n ?? '…'}`}>
      <button type="button" onClick={() => n !== null && setTo(n - 1)} disabled={n === null || n <= 0} aria-label="Scale down by one" title="Scale down by one">
        −
      </button>
      {bare ? children : <span className="mono stepper-n">{n ?? '…'}</span>}
      <button type="button" onClick={() => n !== null && setTo(n + 1)} disabled={n === null || n >= MAX_REPLICAS} aria-label="Scale up by one" title="Scale up by one">
        +
      </button>
      {to !== null && n !== null && (
        <Confirm
          title={`Scale ${name} to ${to}?`}
          confirmLabel={`Scale to ${to}`}
          danger={to === 0}
          requireText={to === 0 ? name : undefined}
          onClose={() => setTo(null)}
          onConfirm={async () => {
            await api.scale(namespace, kind, name, to)
            notify(`Scaled ${kind} ${namespace}/${name} from ${n} to ${to} replicas.`)
            setTick((t) => t + 1)
            onDone()
          }}
        >
          <p>
            <b>{kind}</b> <code>{namespace}/{name}</code>: {n} → <b>{to}</b> replica{to === 1 ? '' : 's'}.
          </p>
          {to === 0 && <p className="warn-text">Scaling to 0 stops every pod of {name}: it goes offline.</p>}
        </Confirm>
      )}
    </span>
  )
}

/** Rollout restart of a workload: every pod replaced gradually, following its update strategy. */
export function RestartWorkload({ target, pods, notify, onDone, onClose }: { target: Pick<PodSummary, 'namespace' | 'workloadKind' | 'workloadName'>; pods: number; notify: Notify; onDone: () => void; onClose: () => void }) {
  const { namespace, workloadKind: kind, workloadName: name } = target
  const all = pods === 1 ? 'its 1 pod' : `all ${pods} pods`
  return (
    <Confirm
      title={pods === 1 ? `Restart ${name}?` : `Restart all pods of ${name}?`}
      confirmLabel={`Restart ${all}`}
      onClose={onClose}
      onConfirm={async () => {
        await api.restart(namespace, kind, name)
        notify(`Restarting ${all} of ${kind} ${namespace}/${name}, one by one.`)
        onDone()
      }}
    >
      <p>
        Replaces <b>{all}</b> of <b>{kind}</b> <code>{namespace}/{name}</code> with fresh ones, like <code>kubectl rollout restart</code>,
        gradually, following the {kind}'s update strategy.
      </p>
      <p className="muted small">To restart only some pods, select them first.</p>
    </Confirm>
  )
}

/** Restarts the chosen pods, one after another: each is stopped and its controller creates a fresh one. */
export function RestartPods({ pods, total, notify, onDone, onClose }: { pods: PodSummary[]; total: number; notify: Notify; onDone: () => void; onClose: () => void }) {
  const one = pods.length === 1
  return (
    <Confirm
      title={one ? `Restart pod ${pods[0].name}?` : `Restart ${pods.length} pods?`}
      confirmLabel={one ? 'Restart pod' : `Restart ${pods.length} pods`}
      onClose={onClose}
      onConfirm={async () => {
        for (const p of pods) await api.restartPod(p.namespace, p.name)
        notify(one ? `Restarting pod ${pods[0].namespace}/${pods[0].name}.` : `Restarting ${pods.length} pods.`)
        onDone()
      }}
    >
      <p>{one ? 'This pod is' : 'These pods are'} stopped, and {one ? 'its controller creates a fresh one' : 'their controllers create fresh ones'} in place ({one ? 'with a new name' : 'with new names'}).</p>
      {!one && (
        <ul className="restart-list mono small">
          {pods.map((p) => (
            <li key={`${p.namespace}/${p.name}`}>{p.name}</li>
          ))}
        </ul>
      )}
      {pods.length >= total && <p className="warn-text">That is every pod of the app: it is down until the new {one ? 'one is' : 'ones are'} ready.</p>}
    </Confirm>
  )
}

/** Scale button for a workload at 0 replicas (no pod to start from). */
export function ScaleUp({ w, notify, onDone }: { w: ScaledDown; notify: Notify; onDone: () => void }) {
  return (
    <span onClick={(e) => e.stopPropagation()}>
      <PodActions
        pod={{ namespace: w.namespace, name: w.name, workloadKind: w.kind, workloadName: w.name }}
        show={['scale']}
        notify={notify}
        onDone={onDone}
        compact
      />
    </span>
  )
}

/**
 * Pause / Resume a whole namespace (an environment): every Deployment and StatefulSet to 0 and back, with the
 * replica counts remembered on the server. Pausing asks to type the namespace name.
 */
export function PauseButton({ state, notify, onDone }: { state: PauseState; notify: Notify; onDone: () => void }) {
  const [open, setOpen] = useState<'pause' | 'resume' | null>(null)
  const ns = state.namespace
  const canPause = state.running > 0 && !state.protectedReason
  return (
    <>
      {state.paused > 0 && (
        <button className="primary" onClick={() => setOpen('resume')} title={`Bring back the ${state.paused} workloads Pause stopped`}>
          ▶ Resume {ns}
        </button>
      )}
      {state.running > 0 && (
        <button
          className="danger"
          onClick={() => setOpen('pause')}
          disabled={!canPause}
          title={state.protectedReason ?? `Scale every Deployment and StatefulSet of ${ns} to 0 to free its memory`}
        >
          ⏸ Pause {ns}
        </button>
      )}
      {open === 'pause' && (
        <Confirm
          title={`Pause ${ns}`}
          confirmLabel={`Pause ${state.running} workloads`}
          danger
          requireText={ns}
          onClose={() => setOpen(null)}
          onConfirm={async () => {
            const r = await api.pause(ns)
            notify(`Paused ${ns}: ${r?.changed.length ?? 0} workloads scaled to 0.`)
            onDone()
          }}
        >
          <p>
            Scales all <b>{state.running}</b> running Deployments and StatefulSets of <code>{ns}</code> to 0, so every app
            in it goes offline and its memory is freed.
          </p>
          <p className="muted small">
            Volumes, Secrets, Services and settings stay. Each workload remembers its replica count; Resume brings them
            back. A redeploy while paused may start an app again.
          </p>
        </Confirm>
      )}
      {open === 'resume' && (
        <Confirm
          title={`Resume ${ns}`}
          confirmLabel={`Resume ${state.paused} workloads`}
          onClose={() => setOpen(null)}
          onConfirm={async () => {
            const r = await api.resume(ns)
            notify(`Resumed ${ns}: ${r?.changed.join(', ') || 'nothing to resume'}.`)
            onDone()
          }}
        >
          <p>
            Brings back the <b>{state.paused}</b> workloads of <code>{ns}</code> that Pause scaled to 0, each with its
            remembered replica count.
          </p>
        </Confirm>
      )}
    </>
  )
}

/** Small toast for action results, bottom centre. */
export function Toast({ message, tone, onClose }: { message: string; tone: 'ok' | 'bad'; onClose: () => void }) {
  useEffect(() => {
    const id = setTimeout(onClose, 5000)
    return () => clearTimeout(id)
  }, [message, onClose])
  return (
    <div className={`toast ${tone}`} role="status">
      <span>{message}</span>
      <button className="icon" onClick={onClose} title="Dismiss">
        ✕
      </button>
    </div>
  )
}
