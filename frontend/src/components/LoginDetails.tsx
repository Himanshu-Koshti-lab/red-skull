import { useEffect, useState } from 'react'
import { age, type Me } from '../api'

/** "Who am I signed in as" strip shown on the landing page. */
export default function LoginDetails({ me }: { me: Me }) {
  const [, tick] = useState(0)
  useEffect(() => {
    const id = setInterval(() => tick((n) => n + 1), 30000) // keep the relative times fresh
    return () => clearInterval(id)
  }, [])

  const when = (iso: string) => `${new Date(iso).toLocaleString()} (${age(iso)} ago)`

  return (
    <section className="login-details card">
      <div className="avatar">{me.username.slice(0, 1).toUpperCase()}</div>
      <div className="ld-main">
        <div className="ld-title">
          Signed in as <b>{me.username}</b>
          {me.roles.map((r) => (
            <span key={r} className={`badge ${r === 'ADMIN' ? 'warn' : 'idle'}`}>
              {r}
            </span>
          ))}
          <span className="muted small">
            {me.admin ? 'can reveal secrets and read runtime env' : 'read-only: secrets stay masked, no exec'}
          </span>
        </div>
        <div className="ld-grid">
          <Item k="Signed in" v={when(me.loginAt)} />
          <Item k="From" v={[displayIp(me.ip), browser(me.userAgent)].filter(Boolean).join(' · ') || '—'} />
          <Item
            k="Previous login"
            v={me.previousLoginAt ? `${when(me.previousLoginAt)}${me.previousLoginIp ? ` from ${displayIp(me.previousLoginIp)}` : ''}` : 'First sign-in since the server started'}
          />
          <Item k="Session" v={`Signs out after ${Math.round(me.sessionTimeoutSeconds / 60)} min idle`} />
        </div>
        {me.failedAttemptsSincePrevious > 0 && (
          <div className="ld-alert">
            ⚠ {me.failedAttemptsSincePrevious} failed sign-in attempt{me.failedAttemptsSincePrevious > 1 ? 's' : ''} on this account before
            this login{me.lastFailedAt ? `, the latest ${age(me.lastFailedAt)} ago` : ''}.
          </div>
        )}
      </div>
    </section>
  )
}

function Item({ k, v }: { k: string; v: string }) {
  return (
    <div className="ld-item">
      <span className="muted">{k}</span>
      <span>{v}</span>
    </div>
  )
}

function browser(ua: string | null): string | null {
  if (!ua) return null
  const name = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : /curl\//.test(ua) ? 'curl' : 'Browser'
  const os = /Windows/.test(ua) ? 'Windows' : /Mac OS X/.test(ua) ? 'macOS' : /Android/.test(ua) ? 'Android' : /Linux/.test(ua) ? 'Linux' : ''
  return os ? `${name} on ${os}` : name
}

function displayIp(ip: string | null): string | null {
  if (!ip) return null
  if (ip === '0:0:0:0:0:0:0:1' || ip === '::1' || ip === '127.0.0.1') return 'localhost'
  return ip
}
