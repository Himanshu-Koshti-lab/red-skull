import { useEffect, useRef, useState, type FormEvent } from 'react'
import { auth, type Me } from '../api'

/**
 * Change your own password. Like sign-in, the passwords are read from the inputs only at submit time (never
 * kept in React state), wiped right after, and sent only RSA-encrypted (see auth.changePassword).
 */
export default function ChangePasswordDialog({ me, onClose, onChanged }: { me: Me; onClose: () => void; onChanged: () => void }) {
  const current = useRef<HTMLInputElement>(null)
  const next = useRef<HTMLInputElement>(null)
  const confirm = useRef<HTMLInputElement>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(false)
  const min = me.policy.minPasswordLength

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && !busy && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [busy, onClose])

  const wipe = () => [current, next, confirm].forEach((r) => r.current && (r.current.value = ''))

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const cur = current.current?.value ?? ''
    const nxt = next.current?.value ?? ''
    const cnf = confirm.current?.value ?? ''
    setError(null)
    if (nxt !== cnf) {
      setError('The new passwords do not match.')
      if (next.current) next.current.value = ''
      if (confirm.current) confirm.current.value = ''
      next.current?.focus()
      return
    }
    if ([...nxt].length < min) {
      setError(`The new password must be at least ${min} characters.`)
      next.current?.focus()
      return
    }
    setBusy(true)
    wipe()
    try {
      await auth.changePassword(cur, nxt)
      setDone(true)
      setTimeout(onChanged, 1200)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      current.current?.focus()
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && !busy && onClose()}>
      <form className="modal card" onSubmit={submit} role="dialog" aria-label="Change password">
        <div className="modal-head">
          <div>
            <div className="modal-title">Change password</div>
            <div className="muted small">
              Signed in as <b>{me.username}</b>. Sent encrypted, stored as a bcrypt hash.
            </div>
          </div>
          <button type="button" className="icon" onClick={onClose} disabled={busy} title="Close (Esc)">
            ✕
          </button>
        </div>
        {done ? (
          <div className="banner ok">Password changed.</div>
        ) : (
          <>
            {error && <div className="banner bad">{error}</div>}
            <label className="field">
              <span>Current password</span>
              <input type="password" ref={current} autoComplete="current-password" autoFocus required />
            </label>
            <label className="field">
              <span>New password</span>
              <input type="password" ref={next} autoComplete="new-password" required />
            </label>
            <label className="field">
              <span>Repeat new password</span>
              <input type="password" ref={confirm} autoComplete="new-password" required />
            </label>
            <ul className="rules muted small">
              <li>At least {min} characters; a passphrase is fine</li>
              <li>Not your username, not the current password</li>
              <li>
                {me.policy.maxFailedAttempts} wrong current passwords in a row lock the account for {me.policy.lockMinutes} min
              </li>
            </ul>
            <div className="modal-actions">
              <button type="button" onClick={onClose} disabled={busy}>
                Cancel
              </button>
              <button className="primary" type="submit" disabled={busy}>
                {busy ? 'Saving…' : 'Change password'}
              </button>
            </div>
          </>
        )}
      </form>
    </div>
  )
}
