import { useEffect, useState } from 'react'
import { age, type Health, type Me, type NamespaceInfo } from '../api'
import { browser, displayIp } from '../format'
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
  onSignOut: () => void
}

const SEVERITY: Record<Health, number> = { bad: 3, warn: 2, ok: 1, idle: 0 }
/** Environments in promotion order; others follow alphabetically. */
const ENV_ORDER = ['dev', 'qa', 'stage', 'prod']
const envRank = (e: string | null) => {
  const i = ENV_ORDER.indexOf(e ?? '')
  return i < 0 ? ENV_ORDER.length : i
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

/** Left rail: brand, namespace navigation and the signed-in session. */
export default function Sidebar({ me, namespaces, stats, total, current, onPick, onPickSet, paused, onSignOut }: Props) {
  const [filter, setFilter] = useState('')
  const q = filter.trim().toLowerCase()
  const list = namespaces.filter((n) => !q || [n.name, n.group ?? '', n.env ?? ''].some((s) => s.toLowerCase().includes(q)))
  // Namespaces labelled group=<g> (infra-dev, product-dev, ...) are shown under their group; without any, a flat list.
  const grouped = namespaces.some((n) => n.group)
  const envs = [...new Set(namespaces.map((n) => n.env).filter((e): e is string => !!e))].sort(
    (a, b) => envRank(a) - envRank(b) || a.localeCompare(b),
  )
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
      </div>

      <div className="sb-section">
        <span>Namespaces</span>
        {current.length > 1 ? (
          <button className="sb-clear" onClick={() => onPick('')} title="Clear the selection: all namespaces">
            {current.length} selected ✕
          </button>
        ) : (
          <span className="sb-count">{namespaces.length}</span>
        )}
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
              const stat = sum(names, stats)
              const on = sameSet(names, current)
              return (
                <div key={s.group ?? ''} className="sb-group">
                  <button
                    className={`sb-group-head ${on ? 'active' : ''}`}
                    onClick={() => onPickSet(names)}
                    aria-pressed={on}
                    title={on ? 'Show all namespaces' : `Show only ${s.group ?? 'the namespaces without a group'}: ${names.join(', ')}`}
                  >
                    <span className={`dot small ${stat.health ?? 'none'}`} />
                    <span className="ns-label">{s.group ?? 'other'}</span>
                    <span className="ns-num">{stat.pods}</span>
                  </button>
                  {s.items.map(item)}
                </div>
              )
            })
          : list.map(item)}
        {list.length === 0 && q && <div className="sb-empty">No namespace matches.</div>}
        <div className="sb-hint">Click to add or remove namespaces</div>
      </nav>

      <Session me={me} onSignOut={onSignOut} />
    </aside>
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

function Session({ me, onSignOut }: { me: Me; onSignOut: () => void }) {
  const [, tick] = useState(0)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [changedNote, setChangedNote] = useState(false)
  useEffect(() => {
    const id = setInterval(() => tick((n) => n + 1), 30000) // keep the relative times fresh
    return () => clearInterval(id)
  }, [])

  const from = [displayIp(me.ip), browser(me.userAgent)].filter(Boolean).join(' · ')
  const prev = me.previousLoginAt
    ? `${age(me.previousLoginAt)} ago${me.previousLoginIp ? ` from ${displayIp(me.previousLoginIp)}` : ''}`
    : 'first since server start'

  return (
    <div className="sb-session">
      {me.failedAttemptsSincePrevious > 0 && (
        <div className="sb-alert">
          ⚠ {me.failedAttemptsSincePrevious} failed sign-in attempt{me.failedAttemptsSincePrevious > 1 ? 's' : ''} before this login
          {me.lastFailedAt ? ` (latest ${age(me.lastFailedAt)} ago)` : ''}
        </div>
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
          <div className="sb-user-cap">{me.admin ? 'Can reveal secrets, restart, scale & delete pods' : 'Read-only · secrets masked'}</div>
        </div>
      </div>
      <dl className="sb-meta">
        <dt>Signed in</dt>
        <dd title={new Date(me.loginAt).toLocaleString()}>
          {age(me.loginAt)} ago{from ? ` · ${from}` : ''}
        </dd>
        <dt>Previous</dt>
        <dd title={me.previousLoginAt ? new Date(me.previousLoginAt).toLocaleString() : ''}>{prev}</dd>
        <dt>Password</dt>
        <dd title={me.passwordChangedAt ? new Date(me.passwordChangedAt).toLocaleString() : ''}>
          {changedNote ? 'changed just now' : me.passwordChangedAt ? `set ${age(me.passwordChangedAt)} ago` : '—'}
        </dd>
        <dt>Idle limit</dt>
        <dd>{Math.round(me.sessionTimeoutSeconds / 60)} min</dd>
      </dl>
      <ThemeSwitch />
      <div className="sb-actions">
        <button onClick={() => setSettingsOpen(true)}>Settings</button>
        <button className="sb-signout" onClick={onSignOut}>
          Sign out
        </button>
      </div>
      {settingsOpen && (
        <SettingsDialog
          me={me}
          onClose={() => setSettingsOpen(false)}
          onPasswordChanged={() => {
            setSettingsOpen(false)
            setChangedNote(true)
          }}
        />
      )}
    </div>
  )
}
