import { useEffect, useState } from 'react'
import { age, auth, type LoginHistoryEntry, type LoginOutcome, type Me } from '../api'
import { browser, displayIp } from '../format'

/*
 * The "Sign-in details" tab of Settings: this session, the previous sign-in, the password policy and the
 * recent login history (stored in PostgreSQL via PGaas). The profile menu shows the short version.
 */

const OUTCOME: Record<LoginOutcome, { label: string; tone: string }> = {
  SUCCESS: { label: 'Signed in', tone: 'ok' },
  BAD_PASSWORD: { label: 'Wrong password', tone: 'warn' },
  UNKNOWN_USER: { label: 'Unknown user', tone: 'warn' },
  LOCKED_OUT: { label: 'Locked out', tone: 'bad' },
  LOCKED: { label: 'Refused: locked', tone: 'bad' },
  RATE_LIMITED: { label: 'Rate limited', tone: 'bad' },
  PASSWORD_CHANGED: { label: 'Password changed', tone: 'idle' },
  PASSWORD_CHANGE_FAILED: { label: 'Wrong current password', tone: 'warn' },
}

export default function SignInDetails({ me }: { me: Me }) {
  const [history, setHistory] = useState<LoginHistoryEntry[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let live = true
    const load = () =>
      auth
        .history(10)
        .then((h) => live && (setHistory(h), setError(null)))
        .catch((e) => live && setError(e instanceof Error ? e.message : String(e)))
    load()
    const id = setInterval(load, 30000)
    return () => {
      live = false
      clearInterval(id)
    }
  }, [me.passwordChangedAt])

  const when = (iso: string | null) => (iso ? `${new Date(iso).toLocaleString()} (${age(iso)} ago)` : '—')
  const p = me.policy

  return (
    <section className="login-details">
      <div className="ld-grid">
        <Item k="Signed in" v={when(me.loginAt)} />
        <Item k="From" v={[displayIp(me.ip), browser(me.userAgent)].filter(Boolean).join(' · ') || '—'} />
        <Item
          k="Previous sign-in"
          v={me.previousLoginAt ? `${when(me.previousLoginAt)}${me.previousLoginIp ? ` from ${displayIp(me.previousLoginIp)}` : ''}` : 'None recorded'}
        />
        <Item
          k="Failed since then"
          v={me.failedAttemptsSincePrevious ? `${me.failedAttemptsSincePrevious}, latest ${age(me.lastFailedAt)} ago` : 'None'}
          tone={me.failedAttemptsSincePrevious ? 'warn' : undefined}
        />
        {me.provider === 'heimdall' ? (
          <Item k="Signed in with" v="Heimdall: your password and account live there" />
        ) : (
          <Item k="Password set" v={when(me.passwordChangedAt)} />
        )}
        <Item k="Idle limit" v={`${Math.round(me.sessionTimeoutSeconds / 60)} min without activity signs you out`} />
        <Item k="Storage" v="bcrypt (cost 12), sent RSA-OAEP encrypted" />
        <Item k="Lockout" v={`${p.maxFailedAttempts} wrong passwords → locked ${p.lockMinutes} min`} />
        <Item k="Rate limit" v={`${p.rateLimitAttempts} attempts / ${Math.round(p.rateLimitWindowSeconds / 60)} min per address`} />
      </div>
      <div className="ld-history">
        <div className="ld-sub">Recent activity</div>
        {error && <div className="banner bad">{error}</div>}
        {!history && !error && <div className="muted small">Loading…</div>}
        {history && history.length === 0 && <div className="muted small">No activity yet.</div>}
        {history && history.length > 0 && (
          <table className="small-table ld-table">
            <tbody>
              {history.map((h, i) => (
                <tr key={`${h.at}-${i}`}>
                  <td className="mono muted" title={new Date(h.at).toLocaleString()}>
                    {age(h.at)} ago
                  </td>
                  <td>
                    <span className={`badge ${OUTCOME[h.outcome]?.tone ?? 'idle'}`}>{OUTCOME[h.outcome]?.label ?? h.outcome}</span>
                  </td>
                  <td className="mono">{displayIp(h.ip) ?? '—'}</td>
                  <td className="muted">{browser(h.userAgent) ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </section>
  )
}

function Item({ k, v, tone }: { k: string; v: string; tone?: string }) {
  return (
    <div className="ld-item">
      <span className="ld-k">{k}</span>
      <span className={tone ? `${tone}-text` : ''}>{v}</span>
    </div>
  )
}
