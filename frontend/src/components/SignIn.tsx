import { AlertCircle, Eye, EyeOff, LockKeyhole, Mail, ShieldCheck } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import portrait from '../assets/clinical-portal.jpg'
import { ApiError, messageOf, signIn } from '../lib/api'
import { Brand, Button, Field } from './ui'
import { ThemeControl } from './PortalChrome'
import { useEndpoint } from '../lib/useResource'

export function SignIn() {
  const [showPassword, setShowPassword] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const registration = useEndpoint<{ enabled: boolean }>('/doctor-registration')

  useEffect(() => { document.title = 'Sign in | MediConnect AI' }, [])

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const values = new FormData(event.currentTarget)
    setBusy(true)
    setError('')
    try { await signIn(String(values.get('email')).trim(), String(values.get('password'))) }
    catch (failure) {
      setError(failure instanceof ApiError && failure.status === 401
        ? 'Sign-in failed. Check your staff email and password.' : messageOf(failure))
    }
    finally { setBusy(false) }
  }

  return <main className="signin">
    <section className="signin-left" aria-labelledby="signin-title">
      <div className="signin-tools"><Brand /><ThemeControl /></div>
      <div className="signin-content">
        <h1 id="signin-title">Sign in to your<br className="hidden sm:block" /> workspace</h1>
        <p>Use your MediConnect AI staff account to continue.</p>
        <form className="signin-form" onSubmit={submit}>
          <Field label="Email address"><span className="input-icon"><Mail size={18} aria-hidden="true" /><input name="email" type="email" autoComplete="username" placeholder="you@clinic.com" maxLength={254} required disabled={busy} /></span></Field>
          <Field label="Password"><span className="input-icon"><LockKeyhole size={18} aria-hidden="true" /><input name="password" type={showPassword ? 'text' : 'password'} autoComplete="current-password" placeholder="Enter your password" maxLength={256} required disabled={busy} /><button type="button" aria-label={showPassword ? 'Hide password' : 'Show password'} onClick={() => setShowPassword(value => !value)}>{showPassword ? <EyeOff size={19} /> : <Eye size={19} />}</button></span></Field>
          {error && <div role="alert" className="form-error"><AlertCircle size={17} />{error}</div>}
          <Button type="submit" busy={busy}>Sign in</Button>
        </form>
        <div className="signin-help flex flex-wrap gap-x-4 gap-y-2">
          <a className="text-link" href="#forgot-password">Forgot password?</a>
          {registration.state.status === 'ready' && registration.state.data.enabled
            ? <a className="text-link" href="#doctor-registration">Apply for doctor access</a>
            : <span>Need access? Contact your clinic administrator.</span>}
        </div>
      </div>
      <footer className="signin-footer"><ShieldCheck size={18} aria-hidden="true" /> Staff access only</footer>
    </section>
    <div className="signin-visual">
      <img src={portrait} alt="" fetchPriority="high" />
      <div className="visual-caption"><span className="visual-rule" /><h2>More time<br />for care.</h2><p>Manage appointments, clinic operations, and patient care from one workspace.</p></div>
    </div>
  </main>
}
