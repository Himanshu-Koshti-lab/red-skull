import { useEffect, useRef, useState, type FormEvent } from 'react'
import { auth, type DevAccount } from '../api'
import ThemeToggle from './ThemeToggle'

export default function LoginPage({ notice, onSignedIn }: { notice: string | null; onSignedIn: () => void }) {
  const [username, setUsername] = useState('')
  // The password is read from the input only at submit time, never kept in React state
  // (so it doesn't show up in React DevTools), and the field is wiped right after.
  const passwordRef = useRef<HTMLInputElement>(null)
  const [hasPassword, setHasPassword] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [devAccounts, setDevAccounts] = useState<DevAccount[]>([])

  useEffect(() => {
    auth.devAccounts().then(setDevAccounts)
  }, [])

  /** Development quick login: one tap signs in through the same encrypted flow. */
  const quickLogin = async (a: DevAccount) => {
    setBusy(true)
    setError(null)
    setUsername(a.username)
    try {
      await auth.login(a.username, a.password)
      onSignedIn()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    const input = passwordRef.current
    const password = input?.value ?? ''
    if (input) input.value = ''
    setHasPassword(false)
    try {
      await auth.login(username.trim(), password)
      onSignedIn()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      input?.focus()
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="login-screen">
      <ThemeToggle className="login-theme" />
      <form className="login-card card" onSubmit={submit}>
        <div className="login-brand">
          <img src="/favicon.svg" alt="" width={40} height={40} />
          <div>
            <div className="login-title">Red Skull</div>
            <div className="muted small">Kubernetes console: pods, logs and env</div>
          </div>
        </div>
        {notice && <div className="banner warn">{notice}</div>}
        {error && <div className="banner bad">{error}</div>}
        <label className="field">
          <span>Username</span>
          <input autoFocus autoComplete="username" value={username} onChange={(e) => setUsername(e.target.value)} required />
        </label>
        <label className="field">
          <span>Password</span>
          <input
            type="password"
            autoComplete="current-password"
            ref={passwordRef}
            onChange={(e) => setHasPassword(e.target.value.length > 0)}
            required
          />
        </label>
        <button className="primary" type="submit" disabled={busy || !username || !hasPassword}>
          {busy ? 'Signing in…' : 'Sign in'}
        </button>
        {devAccounts.length > 0 && (
          <div className="dev-login">
            <div className="dev-login-head">
              <span className="tag dev">dev mode</span>
              <span className="muted small">Tap an account to sign in</span>
            </div>
            {devAccounts.map((a) => (
              <button key={a.username} type="button" className="dev-account" disabled={busy} onClick={() => quickLogin(a)}>
                <span className="avatar small">{a.username.slice(0, 1).toUpperCase()}</span>
                <span className="dev-cred">
                  <span>
                    <b>{a.username}</b>{' '}
                    {a.roles.map((r) => (
                      <span key={r} className={`tag ${r === 'ADMIN' ? 'admin' : ''}`}>
                        {r}
                      </span>
                    ))}
                  </span>
                  <span className="mono muted small">password: {a.password}</span>
                </span>
                <span className="dev-go">→</span>
              </button>
            ))}
          </div>
        )}
      </form>
    </div>
  )
}
