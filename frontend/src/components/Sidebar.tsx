import { useEffect, useState } from 'react'
import { age, type Health, type Me, type NamespaceInfo, type PortForward } from '../api'
import type { Notify } from './Actions'
import SettingsDialog from './SettingsDialog'
import { ThemeSwitch } from '../theme'

export interface NsStat {
  pods: number
  health: Health | null
}

interface Props {
  me: Me
  namespaces: NamespaceInfo[]
  stats: Map<string, NsStat>
  total: NsStat
  /** Selected namespaces; empty = all. */
  current: string[]
  onPick: (ns: string, additive?: boolean) => void
  /** Show exactly these namespaces (a group or an environment); picking the current set again shows all. */
  onPickSet: (names: string[]) => void
  /** Namespaces whose workloads were all paused (scaled to 0 by Pause). */
  paused: Set<string>
  /** Main apps with a local port: forwarding or not, and the command to start it. */
  forwards: PortForward[]
  notify: Notify
  onSignOut: () => void
}

const SEVERITY: Record<Health, number> = { bad: 3, warn: 2, ok: 1, idle: 0 }
/** Environments in promotion order; others follow alphabetically. */
const ENV_ORDER = ['dev', 'qa', 'stage', 'prod']
const envRank = (e: string | null) => {
  const i = ENV_ORDER.indexOf(e ?? '')
  return i < 0 ? ENV_ORDER.length : i
}
/** Environment chips, only when there is a choice: with one environment a chip would just mean "all". */
function environments(namespaces: NamespaceInfo[]) {
  const envs = [...new Set(namespaces.map((n) => n.env).filter((e): e is string => !!e))].sort((a, b) => envRank(a) - envRank(b) || a.localeCompare(b))
  return envs.length > 1 ? envs : []
}
const sameSet = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x))

/** The namespaces of one `group` label (null: no label), in environment order. */
interface Section {
  group: string | null
  items: NamespaceInfo[]
}

function sections(list: NamespaceInfo[]): Section[] {
  const by = new Map<string | null, NamespaceInfo[]>()
  for (const n of list) by.set(n.group, [...(by.get(n.group) ?? []), n])
  return [...by.entries()]
    .sort(([a], [b]) => (a === null ? 1 : b === null ? -1 : a.localeCompare(b)))
    .map(([group, items]) => ({
      group,
      items: [...items].sort((a, b) => envRank(a.env) - envRank(b.env) || (a.env ?? '').localeCompare(b.env ?? '') || a.name.localeCompare(b.name)),
    }))
}

function sum(names: string[], stats: Map<string, NsStat>): NsStat {
  const s: NsStat = { pods: 0, health: null }
  for (const n of names) {
    const x = stats.get(n)
    if (!x) continue
    s.pods += x.pods
    if (x.health && (!s.health || SEVERITY[x.health] > SEVERITY[s.health])) s.health = x.health
  }
  return s
}

const COLLAPSED_KEY = 'red-skull.sidebar-collapsed'

/** Collapsed or not, remembered in this browser (like PGaas). Ctrl+B (⌘B) toggles it too. */
function useCollapsed() {
  const [collapsed, setCollapsed] = useState(() => {
    try {
      return localStorage.getItem(COLLAPSED_KEY) === 'true'
    } catch {
      return false
    }
  })
  useEffect(() => {
    try {
      localStorage.setItem(COLLAPSED_KEY, String(collapsed))
    } catch {
      // storage blocked: the choice lasts for this page only
    }
  }, [collapsed])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'b') {
        e.preventDefault()
        setCollapsed((c) => !c)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  return [collapsed, () => setCollapsed((c) => !c)] as const
}

/**
 * Left rail: brand, namespace navigation and the signed-in session. Collapses to a narrow rail of icons (names in
 * tooltips) with the « button or Ctrl+B.
 */
export default function Sidebar(props: Props) {
  const [collapsed, toggle] = useCollapsed()
  return collapsed ? <CollapsedSidebar {...props} onExpand={toggle} /> : <ExpandedSidebar {...props} onCollapse={toggle} />
}

function ExpandedSidebar({ me, namespaces, stats, total, current, onPick, onPickSet, paused, forwards, notify, onSignOut, onCollapse }: Props & { onCollapse: () => void }) {
  const [filter, setFilter] = useState('')
  const q = filter.trim().toLowerCase()
  const list = namespaces.filter((n) => !q || [n.name, n.group ?? '', n.env ?? ''].some((s) => s.toLowerCase().includes(q)))
  // Namespaces labelled group=<g> (infra-dev, product-dev, ...) are shown under their group; without any, a flat list.
  const grouped = namespaces.some((n) => n.group)
  const envs = environments(namespaces)
  const item = (n: NamespaceInfo) => (
    <NsItem
      key={n.name}
      label={n.name}
      stat={stats.get(n.name) ?? { pods: 0, health: null }}
      active={current.includes(n.name)}
      onClick={() => onPick(n.name, true)}
      terminating={n.phase === 'Terminating'}
      paused={paused.has(n.name)}
      nested={grouped}
    />
  )

  return (
    <aside className="sidebar">
      <div className="sb-brand">
        <img src="/favicon.svg" alt="" width={26} height={26} />
        <div>
          <div className="sb-title">Red Skull</div>
          <div className="sb-sub">Kubernetes console</div>
        </div>
        <button className="icon-btn sb-toggle" onClick={onCollapse} title="Collapse sidebar (Ctrl+B)" aria-label="Collapse sidebar" aria-expanded>
          «
        </button>
      </div>

      <div className="sb-section">
        <span>Namespaces</span>
        <span className="sb-count">{namespaces.length}</span>
      </div>
      {namespaces.length > 8 && (
        <input className="sb-filter" placeholder="Find namespace…" value={filter} onChange={(e) => setFilter(e.target.value)} />
      )}
      {envs.length > 0 && (
        <div className="sb-envs" role="group" aria-label="Environment">
          {envs.map((e) => {
            const names = namespaces.filter((n) => n.env === e).map((n) => n.name)
            const on = sameSet(names, current)
            return (
              <button
                key={e}
                className={`env-chip ${on ? 'active' : ''}`}
                aria-pressed={on}
                onClick={() => onPickSet(names)}
                title={on ? 'Show all namespaces' : `Show the ${e} namespaces: ${names.join(', ')}`}
              >
                {e}
              </button>
            )
          })}
        </div>
      )}

      <nav className="sb-nav">
        <NsItem label="All namespaces" stat={total} active={current.length === 0} onClick={() => onPick('')} all />
        {grouped
          ? sections(list).map((s) => {
              const names = s.items.map((n) => n.name)
              // Lit only when it adds something: a one-namespace group's namespace is lit already.
              const on = sameSet(names, current) && names.length > 1
              // A heading, not a row: its namespaces below already show their health and pod counts.
              return (
                <div key={s.group ?? ''} className="sb-group">
                  <button
                    className={`sb-group-head ${on ? 'active' : ''}`}
                    onClick={() => onPickSet(names)}
                    aria-pressed={on}
                    title={on ? 'Show all namespaces' : `Show only ${s.group ?? 'the namespaces without a group'}: ${names.join(', ')}`}
                  >
                    {s.group ?? 'other'}
                  </button>
                  {s.items.map(item)}
                </div>
              )
            })
          : list.map(item)}
        {list.length === 0 && q && <div className="sb-empty">No namespace matches.</div>}
      </nav>

      <PortForwards forwards={forwards} notify={notify} />

      <Session me={me} onSignOut={onSignOut} />
    </aside>
  )
}

/**
 * The collapsed rail: All, one item per group (or per namespace when none has a group), the environments, and the
 * session as icons. The same picks as the full sidebar; names, pod counts and health are in the tooltips.
 */
function CollapsedSidebar({ me, namespaces, stats, total, current, onPick, onPickSet, paused, onSignOut, onExpand }: Props & { onExpand: () => void }) {
  const [settingsOpen, setSettingsOpen] = useState(false)
  const grouped = namespaces.some((n) => n.group)
  const envs = environments(namespaces)
  const failed = me.failedAttemptsSincePrevious
  return (
    <aside className="sidebar collapsed" aria-label="Sidebar (collapsed)">
      <div className="sb-brand">
        <img src="/favicon.svg" alt="Red Skull" width={26} height={26} title="Red Skull: Kubernetes console" />
      </div>
      <button className="icon-btn sb-toggle" onClick={onExpand} title="Expand sidebar (Ctrl+B)" aria-label="Expand sidebar" aria-expanded={false}>
        »
      </button>

      <nav className="sb-nav" aria-label="Namespaces">
        <RailItem
          label="◎"
          glyph
          title={`All namespaces · ${total.pods} pods`}
          health={total.health}
          active={current.length === 0}
          onClick={() => onPick('')}
        />
        {grouped
          ? sections(namespaces).map((s) => {
              const names = s.items.map((n) => n.name)
              const stat = sum(names, stats)
              const on = sameSet(names, current)
              const name = s.group ?? 'other'
              return (
                <RailItem
                  key={name}
                  label={name.slice(0, 3)}
                  title={`${on ? 'Show all namespaces' : `Show only ${name}`}: ${names.join(', ')} · ${stat.pods} pods`}
                  health={stat.health}
                  active={on}
                  onClick={() => onPickSet(names)}
                />
              )
            })
          : namespaces.map((n) => {
              const stat = stats.get(n.name) ?? { pods: 0, health: null }
              const on = current.includes(n.name)
              return (
                <RailItem
                  key={n.name}
                  label={n.name.slice(0, 2)}
                  title={`${on ? 'Remove' : 'Add'} ${n.name} · ${stat.pods} pods${paused.has(n.name) ? ' · paused' : ''}`}
                  health={stat.health}
                  active={on}
                  onClick={() => onPick(n.name, true)}
                />
              )
            })}
        {envs.length > 0 && (
          <div className="rail-envs" role="group" aria-label="Environment">
            {envs.map((e) => {
              const names = namespaces.filter((n) => n.env === e).map((n) => n.name)
              const on = sameSet(names, current)
              return (
                <RailItem
                  key={e}
                  label={e}
                  title={on ? 'Show all namespaces' : `Show the ${e} namespaces: ${names.join(', ')}`}
                  active={on}
                  onClick={() => onPickSet(names)}
                />
              )
            })}
          </div>
        )}
      </nav>

      <div className="sb-session">
        {failed > 0 && (
          <span className="rail-alert" title={`${failed} failed sign-in attempt${failed > 1 ? 's' : ''} before this login`} role="img" aria-label="Failed sign-in attempts">
            ⚠
          </span>
        )}
        <button
          className="avatar avatar-btn"
          onClick={() => setSettingsOpen(true)}
          title={`${me.username} (${me.roles.join(', ')}) · signed in ${age(me.loginAt)} ago: Settings`}
          aria-label="Settings"
        >
          {me.username.slice(0, 1).toUpperCase()}
        </button>
        <ThemeSwitch compact />
        <button className="icon-btn rail-signout" onClick={onSignOut} title="Sign out" aria-label="Sign out">
          ⏻
        </button>
      </div>
      {settingsOpen && <SettingsDialog me={me} onClose={() => setSettingsOpen(false)} onPasswordChanged={() => setSettingsOpen(false)} />}
    </aside>
  )
}

function RailItem({ label, title, health, active, onClick, glyph }: { label: string; title: string; health?: Health | null; active: boolean; onClick: () => void; glyph?: boolean }) {
  return (
    <button className={`rail-item ${active ? 'active' : ''}`} onClick={onClick} title={title} aria-label={title} aria-pressed={active}>
      <span className={glyph ? 'rail-glyph' : 'rail-abbr'}>{label}</span>
      {health !== undefined && <span className={`dot small ${health ?? 'none'}`} />}
    </button>
  )
}

function NsItem({
  label,
  stat,
  active,
  onClick,
  all,
  terminating,
  paused,
  nested,
}: {
  label: string
  stat: NsStat
  active: boolean
  onClick: () => void
  all?: boolean
  terminating?: boolean
  paused?: boolean
  /** Under a group heading: indented. */
  nested?: boolean
}) {
  return (
    <button
      className={`ns-item ${active ? 'active' : ''} ${stat.pods ? '' : 'empty-ns'} ${nested ? 'nested' : ''}`}
      onClick={onClick}
      title={all ? 'Show all namespaces' : active ? `Remove ${label} from the view` : `Add ${label} to the view`}
      aria-pressed={all ? undefined : active}
    >
      {all ? <span className="ns-glyph">◎</span> : <span className={`dot small ${stat.health ?? 'none'}`} />}
      <span className="ns-label">{label}</span>
      {terminating && <span className="tag">terminating</span>}
      {paused && <span className="tag paused" title="Paused: its apps are scaled to 0. Select it and click Resume.">paused</span>}
      <span className="ns-num">{stat.pods}</span>
    </button>
  )
}

/** Is anything answering on localhost:port? A no-cors request from this browser fails when nothing listens. */
async function listening(port: number): Promise<boolean> {
  if (window.location.hostname === 'localhost' && window.location.port === String(port)) return true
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

/**
 * The main apps' port-forwards: forwarding (click to open) or not (copy the command). Red Skull runs in the
 * cluster, so it cannot start a forward on this machine; the browser checks every 5 seconds.
 */
function PortForwards({ forwards, notify }: { forwards: PortForward[]; notify: Notify }) {
  const [up, setUp] = useState<Map<number, boolean>>(new Map())
  const key = forwards.map((f) => f.localPort).join(',')
  useEffect(() => {
    if (!key) return
    let live = true
    const ports = key.split(',').map(Number)
    const check = () =>
      ports.forEach((p) =>
        listening(p).then((ok) => {
          if (live) setUp((m) => (m.get(p) === ok ? m : new Map(m).set(p, ok)))
        }),
      )
    check()
    const id = setInterval(check, 5000)
    return () => {
      live = false
      clearInterval(id)
    }
  }, [key])
  if (forwards.length === 0) return null

  const copy = async (f: PortForward) => {
    const cmd = `kubectl -n ${f.namespace} port-forward svc/${f.service} ${f.localPort}:${f.port}`
    try {
      await navigator.clipboard.writeText(cmd)
      notify(`Copied: ${cmd}`)
    } catch {
      notify(`Copy failed. Run: ${cmd}`, 'bad')
    }
  }
  const on = forwards.filter((f) => up.get(f.localPort)).length
  return (
    <div className="sb-ports">
      <div className="sb-section">
        <span>Port forwards</span>
        <span className="sb-count">
          {on}/{forwards.length}
        </span>
      </div>
      <div className="sb-port-list">
        {forwards.map((f) => {
          const ok = up.get(f.localPort)
          return ok ? (
            <a key={`${f.namespace}/${f.service}`} className="sb-port" href={`http://localhost:${f.localPort}`} target="_blank" rel="noreferrer" title={`Forwarding: open http://localhost:${f.localPort}`}>
              <span className="dot small ok" />
              <span className="ns-label">{f.app}</span>
              <span className="sb-port-num">:{f.localPort}</span>
            </a>
          ) : (
            <button key={`${f.namespace}/${f.service}`} className="sb-port off" onClick={() => copy(f)} title={`Not forwarding. Click to copy:\nkubectl -n ${f.namespace} port-forward svc/${f.service} ${f.localPort}:${f.port}`}>
              <span className="dot small none" />
              <span className="ns-label">{f.app}</span>
              <span className="sb-port-num">:{f.localPort}</span>
              <span className="sb-port-copy">copy</span>
            </button>
          )
        })}
      </div>
    </div>
  )
}

/** The signed-in user. Sign-in times, history and the idle limit are in Settings, said once there. */
function Session({ me, onSignOut }: { me: Me; onSignOut: () => void }) {
  const [settingsOpen, setSettingsOpen] = useState(false)
  return (
    <div className="sb-session">
      {me.failedAttemptsSincePrevious > 0 && (
        <button className="sb-alert" onClick={() => setSettingsOpen(true)} title="See the sign-in details">
          ⚠ {me.failedAttemptsSincePrevious} failed sign-in attempt{me.failedAttemptsSincePrevious > 1 ? 's' : ''} before this login
          {me.lastFailedAt ? ` (latest ${age(me.lastFailedAt)} ago)` : ''}
        </button>
      )}
      <div className="sb-user">
        <span className="avatar">{me.username.slice(0, 1).toUpperCase()}</span>
        <div className="sb-user-main">
          <div className="sb-user-name">
            {me.username}
            {me.roles.map((r) => (
              <span key={r} className={`tag ${r === 'ADMIN' ? 'admin' : ''}`}>
                {r}
              </span>
            ))}
          </div>
          <div className="sb-user-cap">{me.admin ? 'Reveal secrets, restart, scale & delete pods' : 'Read-only · secrets masked'}</div>
        </div>
      </div>
      <ThemeSwitch />
      <div className="sb-actions">
        <button onClick={() => setSettingsOpen(true)}>Settings</button>
        <button className="sb-signout" onClick={onSignOut}>
          Sign out
        </button>
      </div>
      {settingsOpen && <SettingsDialog me={me} onClose={() => setSettingsOpen(false)} onPasswordChanged={() => setSettingsOpen(false)} />}
    </div>
  )
}
