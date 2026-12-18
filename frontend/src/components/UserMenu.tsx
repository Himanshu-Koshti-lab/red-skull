import { useEffect, useRef, useState } from 'react'
import { age, type Me } from '../api'
import { ThemeSwitch } from '../theme'
import SettingsDialog from './SettingsDialog'

/**
 * Profile menu at the right of the toolbar: the avatar opens a panel with who is signed in, the dark / light switch,
 * Settings and Sign out. It closes on Escape or a click elsewhere. An amber dot on the avatar flags failed sign-in
 * attempts since the previous login.
 */
export default function UserMenu({ me, onSignOut }: { me: Me; onSignOut: () => void }) {
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!open) return
    const away = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false)
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      setOpen(false)
      button.current?.focus()
    }
    document.addEventListener('mousedown', away)
    document.addEventListener('keydown', esc)
    return () => {
      document.removeEventListener('mousedown', away)
      document.removeEventListener('keydown', esc)
    }
  }, [open])
  const failed = me.failedAttemptsSincePrevious
  const settings = () => {
    setOpen(false)
    setSettingsOpen(true)
  }
  return (
    <div className="user-menu" ref={ref}>
      <button
        ref={button}
        className="avatar-btn"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Account: ${me.username}`}
        title={`${me.username} (${me.roles.join(', ')}) · signed in ${age(me.loginAt)} ago`}
      >
        <span className="avatar">{me.username.slice(0, 1).toUpperCase()}</span>
        {failed > 0 && <span className="avatar-alert" aria-hidden="true" />}
      </button>
      {open && (
        <div className="user-menu-panel" role="menu" aria-label="Account">
          <div className="um-user">
            <span className="avatar">{me.username.slice(0, 1).toUpperCase()}</span>
            <div className="um-user-main">
              <div className="um-name">
                {me.username}
                {me.roles.map((r) => (
                  <span key={r} className={`tag ${r === 'ADMIN' ? 'admin' : ''}`}>
                    {r}
                  </span>
                ))}
              </div>
              <div className="um-cap">{me.admin ? 'Reveal secrets, restart, scale & delete pods' : 'Read-only · secrets masked'}</div>
            </div>
          </div>
          {failed > 0 && (
            <button className="um-alert" role="menuitem" onClick={settings} title="See the sign-in details">
              ⚠ {failed} failed sign-in attempt{failed > 1 ? 's' : ''} before this login
              {me.lastFailedAt ? ` (latest ${age(me.lastFailedAt)} ago)` : ''}
            </button>
          )}
          <div className="user-menu-section">
            <span className="user-menu-label">Theme</span>
            <ThemeSwitch />
          </div>
          <div className="user-menu-actions">
            <button role="menuitem" onClick={settings}>
              Settings
            </button>
            <button
              role="menuitem"
              onClick={() => {
                setOpen(false)
                onSignOut()
              }}
            >
              ⏻ Sign out
            </button>
          </div>
        </div>
      )}
      {settingsOpen && <SettingsDialog me={me} onClose={() => setSettingsOpen(false)} onPasswordChanged={() => setSettingsOpen(false)} />}
    </div>
  )
}
