import { useEffect, useRef, useState, type FormEvent } from 'react'
import { auth, HEIMDALL_SIGN_IN_URL, type DevAccount } from '../api'
import { ThemeSwitch } from '../theme'

/** Why the last Heimdall sign-in came back without a session (?signin=… from the server). */
const HEIMDALL_ERRORS: Record<string, string> = {
  cancelled: 'Sign-in was cancelled at Heimdall.',
  failed: 'Heimdall sign-in did not complete: please try again, or sign in with your password.',
}

export default function LoginPage({ notice, onSignedIn }: { notice: string | null; onSignedIn: () => void }) {
  const [username, setUsername] = useState('')
  // The password is read from the input only at submit time, never kept in React state
  // (so it doesn't show up in React DevTools), and the field is wiped right after.
  const passwordRef = useRef<HTMLInputElement>(null)
  const [hasPassword, setHasPassword] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [devAccounts, setDevAccounts] = useState<DevAccount[]>([])
  const [heimdall, setHeimdall] = useState(false)
  const [signin] = useState(() => {
    const q = new URLSearchParams(window.location.search)
    return { reason: q.get('signin'), sub: q.get('sub') }
  })

  useEffect(() => {
    auth.devAccounts().then(setDevAccounts)
    auth.options().then((o) => setHeimdall(o.heimdall))
    // Keep the reason on screen, but not in the address bar (a reload should not show it again).
    if (window.location.search) window.history.replaceState(null, '', window.location.pathname)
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
      <ThemeSwitch className="login-theme" />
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
        {!error && signin.reason === 'not-allowed' && (
          <div className="banner bad" role="alert">
            Your Heimdall account has no access to Red Skull yet. Ask an admin to add this id:
            <code className="sub-id">{signin.sub}</code>
          </div>
        )}
        {!error && signin.reason && signin.reason !== 'not-allowed' && (
          <div className="banner bad" role="alert">
            {HEIMDALL_ERRORS[signin.reason] ?? HEIMDALL_ERRORS.failed}
          </div>
        )}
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
        {heimdall && (
          <>
            <div className="login-or" aria-hidden="true">
              <span>or</span>
            </div>
            <a className="button sso" href={HEIMDALL_SIGN_IN_URL}>
              <span className="sso-mark" aria-hidden="true">
                ᚺ
              </span>
              Sign in with Heimdall
            </a>
          </>
        )}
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
