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
  onSignOut: () => void
}

/** Left rail: brand, namespace navigation and the signed-in session. */
export default function Sidebar({ me, namespaces, stats, total, current, onPick, onSignOut }: Props) {
  const [filter, setFilter] = useState('')
  const q = filter.trim().toLowerCase()
  const list = namespaces.filter((n) => !q || n.name.toLowerCase().includes(q))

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

      <nav className="sb-nav">
        <NsItem label="All namespaces" stat={total} active={current.length === 0} onClick={() => onPick('')} all />
        {list.map((n) => (
          <NsItem
            key={n.name}
            label={n.name}
            stat={stats.get(n.name) ?? { pods: 0, health: null }}
            active={current.includes(n.name)}
            onClick={() => onPick(n.name, true)}
            terminating={n.phase === 'Terminating'}
          />
        ))}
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
}: {
  label: string
  stat: NsStat
  active: boolean
  onClick: () => void
  all?: boolean
  terminating?: boolean
}) {
  return (
    <button
      className={`ns-item ${active ? 'active' : ''} ${stat.pods ? '' : 'empty-ns'}`}
      onClick={onClick}
      title={all ? 'Show all namespaces' : active ? `Remove ${label} from the view` : `Add ${label} to the view`}
      aria-pressed={all ? undefined : active}
    >
      {all ? <span className="ns-glyph">◎</span> : <span className={`dot small ${stat.health ?? 'none'}`} />}
      <span className="ns-label">{label}</span>
      {terminating && <span className="tag">terminating</span>}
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
