import type { PortForward } from '../api'
import type { Notify } from './Actions'

/** Forwarding: the local port, a link to open it. Not: "copy" puts the kubectl port-forward command on the clipboard. */
export default function ForwardCell({ f, up, notify }: { f: PortForward; up: boolean; notify: Notify }) {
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
