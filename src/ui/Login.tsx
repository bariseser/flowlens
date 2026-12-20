import { useState } from 'react'
import { errorText } from '../lib/hooks'
import { Logo } from './Logo'
import { Credits } from './Credits'

declare const __APP_VERSION__: string

interface Props {
  onLogin: (username: string, password: string) => Promise<void>
  onDemo: () => void
  checking: boolean
}

export function Login({ onLogin, onDemo, checking }: Props) {
  const [user, setUser] = useState('')
  const [pass, setPass] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  return (
    <div className="login">
      <form
        className="login-card"
        onSubmit={async (e) => {
          e.preventDefault()
          setBusy(true)
          setError(null)
          try {
            await onLogin(user, pass)
          } catch (err) {
            setError(errorText(err))
          } finally {
            setBusy(false)
          }
        }}
      >
        <div className="login-brand">
          <Logo size={34} />
          <div>
            <h1>Flowlens</h1>
            <p className="muted">A modern console for Apache NiFi 2.x · v{__APP_VERSION__}</p>
          </div>
        </div>
        {checking ? (
          <p className="muted">Checking for an existing NiFi session…</p>
        ) : (
          <>
            <label className="field">
              <span>Username</span>
              <input value={user} onChange={(e) => setUser(e.target.value)} autoComplete="username" autoFocus />
            </label>
            <label className="field">
              <span>Password</span>
              <input type="password" value={pass} onChange={(e) => setPass(e.target.value)} autoComplete="current-password" />
            </label>
            {error && <div className="callout bad">{error}</div>}
            <button className="btn primary block" disabled={busy || !user || !pass}>
              {busy ? 'Signing in…' : 'Sign in to NiFi'}
            </button>
            <p className="muted small">
              Uses NiFi's username/password login (single-user, LDAP or Kerberos providers). With OIDC or SAML, sign in through NiFi on the same origin first and reload — the session is picked up automatically.
            </p>
          </>
        )}
        <div className="divider">
          <span>or</span>
        </div>
        <button type="button" className="btn block" onClick={onDemo}>
          Explore with a simulated NiFi
        </button>
        <p className="muted small trademark">Apache NiFi and NiFi are trademarks of the Apache Software Foundation. Flowlens is an independent project, not affiliated with the ASF.</p>
        <div className="login-credits">
          <Credits compact />
        </div>
      </form>
    </div>
  )
}
