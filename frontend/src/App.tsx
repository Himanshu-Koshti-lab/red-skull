import { useCallback, useEffect, useState } from 'react'
import { AUTH_EXPIRED, auth, type Me } from './api'
import Dashboard from './components/Dashboard'
import LoginPage from './components/LoginPage'

/** Shows the login page until /api/auth/me succeeds, and returns to it whenever the session expires. */
export default function App() {
  const [me, setMe] = useState<Me | null | undefined>(undefined) // undefined = still checking
  const [notice, setNotice] = useState<string | null>(null)

  const loadMe = useCallback(async () => {
    try {
      setMe(await auth.me())
    } catch (e) {
      setMe(null)
      setNotice(`Cannot reach the server: ${e instanceof Error ? e.message : e}`)
    }
  }, [])

  useEffect(() => {
    loadMe()
  }, [loadMe])

  useEffect(() => {
    const onExpired = () => {
      setMe((cur) => {
        if (cur) setNotice('Your session has expired. Please sign in again.')
        return null
      })
    }
    window.addEventListener(AUTH_EXPIRED, onExpired)
    return () => window.removeEventListener(AUTH_EXPIRED, onExpired)
  }, [])

  const signOut = async () => {
    await auth.logout().catch(() => undefined)
    setNotice('You have been signed out.')
    setMe(null)
  }

  if (me === undefined) return <div className="empty">Loading…</div>
  if (me === null)
    return (
      <LoginPage
        notice={notice}
        onSignedIn={() => {
          setNotice(null)
          loadMe()
        }}
      />
    )
  return <Dashboard key={me.username} me={me} onSignOut={signOut} />
}
