import { useEffect, useState } from 'react'
import type { Me } from '../api'
import ChangePasswordForm from './ChangePasswordForm'
import SignInDetails from './SignInDetails'

type Tab = 'signin' | 'password'

/** The profile menu's Settings item: your sign-in details and history, and changing your password. */
export default function SettingsDialog({ me, onClose, onPasswordChanged }: { me: Me; onClose: () => void; onPasswordChanged: () => void }) {
  const [tab, setTab] = useState<Tab>('signin')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && !busy && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [busy, onClose])

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && !busy && onClose()}>
      <div className="modal card settings" role="dialog" aria-label="Settings">
        <div className="modal-head">
          <div className="modal-title">Settings</div>
          <button type="button" className="icon" onClick={onClose} disabled={busy} title="Close (Esc)">
            ✕
          </button>
        </div>
        <div className="tabs settings-tabs" role="tablist">
          <button role="tab" aria-selected={tab === 'signin'} className={tab === 'signin' ? 'active' : ''} onClick={() => setTab('signin')} disabled={busy}>
            Sign-in details
          </button>
          {me.provider !== 'heimdall' && (
            <button role="tab" aria-selected={tab === 'password'} className={tab === 'password' ? 'active' : ''} onClick={() => setTab('password')}>
              Change password
            </button>
          )}
        </div>
        {tab === 'signin' ? (
          <SignInDetails me={me} />
        ) : (
          <ChangePasswordForm me={me} onCancel={onClose} onChanged={onPasswordChanged} onBusy={setBusy} />
        )}
      </div>
    </div>
  )
}
