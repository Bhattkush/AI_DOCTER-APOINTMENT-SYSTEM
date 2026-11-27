import { useState } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { ArrowRight, CalendarDays, LockKeyhole, ShieldCheck, Stethoscope, UserRound } from './icons'
import { api, register, signIn } from './api'
import { useAction } from './data'
import { Brand, Button, Card, Copy, Field, Header, Loading, Notice, Screen, c, s } from './ui'

const slides = [
  { title: 'Care starts here', detail: 'Find doctors and clinics, see available times, and book the visit that works for you.', icon: Stethoscope },
  { title: 'Book with confidence', detail: 'Review the clinic, appointment time and any booking access fee before you confirm.', icon: CalendarDays },
  { title: 'Your care, in one place', detail: 'Check your appointments, digital prescriptions and medical records from your account.', icon: ShieldCheck },
]

export function Splash({ error, retry }) {
  return <View style={styles.splash}><Brand light /><View style={styles.splashStatus}>
    {error ? <Notice retry={retry}>{error}</Notice> : <Loading label="Opening your account" />}
  </View></View>
}

export function Onboarding({ finish }) {
  const [index, setIndex] = useState(0)
  const { run, busy, error } = useAction()
  const { title, detail, icon: Icon } = slides[index]
  const done = () => run(finish)
  return <Screen><Brand /><View style={styles.stage}>
    <View style={styles.orbitOuter}><View style={styles.orbitInner}><View style={styles.heroMark}><Icon size={57} color="#A2F2E1" strokeWidth={1.55} /></View></View></View>
    <View style={styles.dots} accessibilityLabel={`Step ${index + 1} of ${slides.length}`}>{slides.map((slide, i) => <View key={slide.title} style={[styles.dot, i === index && styles.dotActive]} />)}</View>
  </View>
  <Header title={title} /><Copy>{detail}</Copy><Notice>{error}</Notice><View style={styles.bottom}>
    <Button icon={ArrowRight} busy={busy} onPress={index === slides.length - 1 ? done : () => setIndex(i => i + 1)}>{index === slides.length - 1 ? 'Get started' : 'Continue'}</Button>
    {index < slides.length - 1 && <Button kind="secondary" onPress={done} disabled={busy}>Skip</Button>}
  </View></Screen>
}

export function Access() {
  const [create, setCreate] = useState(false)
  const [checkEmail, setCheckEmail] = useState(false)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const { run, busy, error, setError } = useAction()
  const switchMode = value => {
    setCreate(value); setCheckEmail(false); setPassword(''); setConfirmation(''); setError('')
  }
  const submit = () => {
    const address = email.trim()
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) return setError('Enter a valid email address.')
    if (!password || (create && password.length < 8)) return setError(create ? 'Use at least eight characters.' : 'Enter your password.')
    if (create && password !== confirmation) return setError('The passwords do not match.')
    return run(async () => {
      if (create) {
        await register(address, password)
        setCheckEmail(true)
        setPassword('')
        setConfirmation('')
      } else await signIn(address, password)
    })
  }
  return <Screen><Brand /><Header title={checkEmail ? 'Check your email' : create ? 'Create your account' : 'Welcome back'} subtitle="Patient access" />
    {checkEmail ? <><Card><Copy>Check your inbox for a confirmation link. After confirming your email, return here to sign in.</Copy></Card>
      <Button icon={ArrowRight} onPress={() => switchMode(false)}>Go to sign in</Button></> : <>
      <Card><Field label="Email address" value={email} onChangeText={setEmail} autoCapitalize="none" autoCorrect={false} autoComplete="email" keyboardType="email-address" maxLength={320} placeholder="you@example.com" />
        <Field label="Password" value={password} onChangeText={setPassword} secureTextEntry autoCapitalize="none" autoComplete={create ? 'new-password' : 'current-password'} maxLength={256} />
        {create && <Field label="Confirm password" value={confirmation} onChangeText={setConfirmation} secureTextEntry autoCapitalize="none" autoComplete="new-password" maxLength={256} />}
        <Notice>{error}</Notice><Button icon={create ? UserRound : LockKeyhole} busy={busy} onPress={submit}>{create ? 'Create account' : 'Sign in'}</Button>
      </Card>
      <Button kind="secondary" disabled={busy} onPress={() => switchMode(!create)}>{create ? 'Already have an account? Sign in' : 'New here? Create an account'}</Button>
    </>}
  </Screen>
}

export function Profile({ profile, onSave, back, onSignOut }) {
  const [name, setName] = useState(profile?.display_name || '')
  const { run, busy, error, setError } = useAction()
  return <Screen><Header title={profile ? 'Patient profile' : 'Set up your profile'} subtitle="Your account" back={back} />
    <Card><View style={s.tile}><UserRound size={23} color={c.teal} /></View><Copy>Enter the name your clinic should use for appointment bookings.</Copy>
      <Field label="Full name" value={name} maxLength={150} autoComplete="name" onChangeText={setName} autoCapitalize="words" />
      <Notice>{error}</Notice><Button busy={busy} onPress={() => {
        const display_name = name.trim()
        if (!display_name) return setError('Enter your full name.')
        return run(async () => onSave(await api('/patients/me', { method: 'PUT', data: { display_name } })))
      }}>Save profile</Button>
    </Card>
    {onSignOut && <Button kind="secondary" disabled={busy} onPress={onSignOut}>Sign out</Button>}
  </Screen>
}

const styles = StyleSheet.create({
  splash: { flex: 1, backgroundColor: c.dark, justifyContent: 'center', alignItems: 'center', padding: 24 },
  splashStatus: { marginTop: 16, backgroundColor: '#EFF8FB', borderRadius: 17 },
  stage: { minHeight: 230, borderRadius: 28, gap: 13, backgroundColor: c.dark, alignItems: 'center', justifyContent: 'center', paddingVertical: 22 },
  orbitOuter: { width: 175, height: 175, borderWidth: 1, borderColor: '#345970', borderRadius: 88, alignItems: 'center', justifyContent: 'center' },
  orbitInner: { width: 137, height: 137, borderWidth: 1, borderColor: '#497389', borderRadius: 69, alignItems: 'center', justifyContent: 'center' },
  heroMark: { width: 98, height: 98, borderRadius: 31, backgroundColor: '#204C60', alignItems: 'center', justifyContent: 'center' },
  dots: { flexDirection: 'row', gap: 7 },
  dot: { height: 7, width: 7, backgroundColor: '#718DA2', borderRadius: 4 },
  dotActive: { width: 23, backgroundColor: '#95E3D7' },
  bottom: { gap: 10, marginTop: 'auto' },
})
