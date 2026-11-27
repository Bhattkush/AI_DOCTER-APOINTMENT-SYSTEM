import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { ContactField, PasswordFields, contactNumber, readPasswordPair } from './StaffFields'
import { Button, Centered, Field, Panel, Result } from './ui'
import { messageOf, write } from '../lib/api'
import { useEndpoint } from '../lib/useResource'

export type AccessMode = 'doctor-registration' | 'forgot-password' | 'reset-password'

export function AccountAccess({ mode, token }: { mode: AccessMode; token: string }) {
  const [resetToken, setResetToken] = useState(token)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [completed, setCompleted] = useState(false)
  const applying = mode === 'doctor-registration'
  const resetting = mode === 'reset-password'
  const settings = useEndpoint<{ enabled: boolean }>(applying ? '/doctor-registration' : null)
  const title = applying ? 'Apply for doctor access' : resetting ? 'Reset your password' : 'Forgot password'

  useEffect(() => {
    document.title = `${title} | MediConnect AI`
    if (resetting && token) window.history.replaceState(null, '', '#reset-password')
  }, [title, resetting, token])

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    setBusy(true); setError('')
    const form = new FormData(event.currentTarget)
    const email = String(form.get('email') || '').trim()
    try {
      if (applying) {
        await write('/doctor-registration', 'POST', {
          email, display_name: String(form.get('display_name') || '').trim(), contact_phone: contactNumber(form, true), ...readPasswordPair(form),
        })
      } else if (resetting) {
        await write('/auth/recovery/reset', 'POST', { token_hash: resetToken, ...readPasswordPair(form) })
        setResetToken('')
      } else {
        await write('/auth/recovery', 'POST', { email })
      }
      setCompleted(true)
    } catch (failure) { setError(messageOf(failure)) }
    finally { setBusy(false) }
  }

  const form = <form className="signin-form" onSubmit={submit}>
    {applying && <Field label="Full name"><input name="display_name" autoComplete="name" maxLength={150} required disabled={busy} /></Field>}
    {!resetting && <Field label="Email address"><input name="email" type="email" autoComplete="email" maxLength={254} required disabled={busy} /></Field>}
    {applying && <ContactField required />}
    {(applying || resetting) && <PasswordFields label={resetting ? 'New password' : 'Password'} />}
    {error && <p className="form-error" role="alert">{error}</p>}
    <Button type="submit" busy={busy}>{applying ? 'Submit application' : resetting ? 'Reset password' : 'Send reset link'}</Button>
  </form>

  return <Centered><Panel title={title}>
    {completed ? <p role="status">{applying
      ? 'Check your email for a confirmation link. An administrator reviews your application before doctor access begins.'
      : resetting ? 'Your password has been updated. Sign in with your new password.'
      : 'If there is an account for that email, check your inbox for a reset link.'}</p>
      : applying ? <Result state={settings.state} retry={settings.retry}>{({ enabled }) => enabled
        ? form : <p>Doctor self-registration is closed. Contact your clinic administrator for access.</p>}</Result>
      : resetting && !resetToken ? <p>Open a password reset link from your email or <a href="#forgot-password" className="text-link">request a new link</a>.</p>
      : form}
    <div className="mt-4"><a className="text-link" href="#signin">Back to sign in</a></div>
  </Panel></Centered>
}
