import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'
import { BackHandler, KeyboardAvoidingView, Platform, Pressable, StyleSheet, Text, View } from 'react-native'
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context'
import { StatusBar } from 'expo-status-bar'
import * as NativeSplash from 'expo-splash-screen'
import { CalendarDays, Compass, House, UserRound } from './src/icons'
import { getSecure, messageOf, putSecure, restoreSession, signedIn, signOut, subscribeSession } from './src/api'
import { Access, Onboarding, Profile, Splash } from './src/access'
import { disablePush, Inbox, Password, pushNavigation, RecordDetails, Records, Settings } from './src/account'
import { useData, usePage } from './src/data'
import { Directory, DoctorProfile, Home } from './src/discover'
import { AppointmentDetails, Appointments, BookingReview, Confirmation, Payment, Slots } from './src/visits'
import { Voice } from './src/voice'
import { Button, Card, Copy, Header, Notice, Screen, c } from './src/ui'

const onboardingKey = 'mediconnect.patient.onboarding'
const tabs = [
  { name: 'home', label: 'Home', icon: House },
  { name: 'find', label: 'Find care', icon: Compass },
  { name: 'appointments', label: 'Visits', icon: CalendarDays },
  { name: 'settings', label: 'Account', icon: UserRound },
]
const isTab = (name, params) => tabs.some(tab => tab.name === name) && !params.clinic

void NativeSplash.preventAutoHideAsync().catch(() => null)

async function leave() {
  await disablePush().catch(() => null)
  await signOut()
}

function Workspace({ account, profile, updateProfile }) {
  const [stack, setStack] = useState([{ name: 'home', params: {}, tab: 'home' }])
  const unread = usePage('/notifications', { unread_only: true }, 0, 1)
  const current = stack[stack.length - 1]
  const go = useCallback((name, params = {}, reset = false) => {
    setStack(previous => {
      const tab = isTab(name, params) ? name : previous[previous.length - 1].tab
      const next = { name, params, tab }
      if (isTab(name, params)) return [next]
      return reset ? [{ name: 'home', params: {}, tab: 'home' }, next] : [...previous, next]
    })
  }, [])
  const back = useCallback(() => setStack(previous => previous.length > 1 ? previous.slice(0, -1) : previous), [])
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (stack.length > 1) { back(); return true }
      if (current.name !== 'home') { go('home'); return true }
      return false
    })
    return () => sub.remove()
  }, [stack.length, current.name, back, go])
  useEffect(() => {
    let disposed = false
    let cleanup
    pushNavigation(() => { if (!disposed) go('notifications') }, unread.reload).then(unsubscribe => {
      if (disposed) unsubscribe()
      else cleanup = unsubscribe
    }).catch(() => null)
    return () => { disposed = true; cleanup?.() }
  }, [go, unread.reload])
  useEffect(() => { unread.reload() }, [current, unread.reload])

  const routes = {
    home: Home, find: Directory, doctor: DoctorProfile, slots: Slots, review: BookingReview,
    payment: Payment, confirmation: Confirmation, appointments: Appointments, appointment: AppointmentDetails,
    notifications: Inbox, records: Records, record: RecordDetails, settings: Settings, profile: Profile, password: Password, voice: Voice,
  }
  const Page = routes[current.name]
  const selected = current.tab
  const pageKey = `${current.name}-${stack.length}-${current.params.clinic?.id || ''}-${current.params.type || ''}-${current.params.term || ''}-${current.params.specialization || ''}`
  return <View style={styles.app}>
    <View style={styles.page}><Page key={pageKey} {...current.params} params={current.params} account={account} profile={profile}
      unread={!!unread.value?.items.length} updateUnread={unread.reload}
      go={go} back={stack.length > 1 ? back : undefined} onSave={value => { updateProfile(value); back() }} onSignOut={leave} /></View>
    {stack.length === 1 && <View style={styles.tabs}>
      {tabs.map(({ name, label, icon: Icon }) => <Pressable key={name} accessibilityRole="tab" accessibilityState={{ selected: selected === name }}
        accessibilityLabel={label} onPress={() => go(name)} style={[styles.tab, selected === name && styles.tabActive]}>
        <Icon size={22} color={selected === name ? c.blue : c.muted} />
        <Text style={[styles.tabLabel, selected === name && { color: c.blue }]}>{label}</Text>
      </Pressable>)}
    </View>}
  </View>
}

function PatientGate() {
  const me = useData('/auth/me')
  const roleAllowed = me.status === 'ready' && (me.value.roles.includes('patient') || me.value.roles.length === 0)
  const patient = useData(roleAllowed ? '/patients/me' : null)
  const [saved, setSaved] = useState(null)
  if (me.status === 'loading' || (!saved && patient.status === 'loading')) return <Splash />
  if (me.status === 'error') return <GateError data={me} />
  if (!roleAllowed) return <Screen><Header title="Patient sign-in required" /><Card><Copy>Use your patient account to continue. Staff accounts can sign in to the web portal.</Copy><Button onPress={() => void signOut().catch(() => null)}>Sign out</Button></Card></Screen>
  if (!saved && patient.status === 'error' && patient.statusCode === 404) return <Profile onSave={setSaved} onSignOut={() => void signOut().catch(() => null)} />
  if (!saved && patient.status === 'error') return <GateError data={patient} />
  if (!saved && !patient.value) return <Splash />
  return <Workspace account={me.value} profile={saved || patient.value} updateProfile={setSaved} />
}

function GateError({ data }) {
  return <Screen><Header title="Opening your account" /><Notice retry={data.reload}>{data.error}</Notice>
    <Button kind="secondary" onPress={() => void signOut().catch(() => null)}>Sign out</Button></Screen>
}

function Root() {
  const [boot, setBoot] = useState({ status: 'loading' })
  const active = useSyncExternalStore(subscribeSession, signedIn)
  const bootstrap = useCallback(async () => {
    setBoot({ status: 'loading' })
    try {
      const onboarded = await getSecure(onboardingKey)
      await restoreSession()
      setBoot({ status: 'ready', onboarded: !!onboarded })
    } catch (error) { setBoot({ status: 'error', error: messageOf(error) }) }
  }, [])
  useEffect(() => { void bootstrap() }, [bootstrap])
  const finish = async () => {
    await putSecure(onboardingKey, '1')
    setBoot({ status: 'ready', onboarded: true })
  }
  const opening = boot.status !== 'ready'
  return <SafeAreaView style={[styles.app, opening && styles.splash]} onLayout={() => { void NativeSplash.hideAsync().catch(() => null) }}>
    <StatusBar style={opening ? 'light' : 'dark'} />
    <KeyboardAvoidingView style={styles.page} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      {opening ? <Splash error={boot.error} retry={bootstrap} /> : active ? <PatientGate /> : boot.onboarded ? <Access /> : <Onboarding finish={finish} />}
    </KeyboardAvoidingView>
  </SafeAreaView>
}

export default function App() { return <SafeAreaProvider><Root /></SafeAreaProvider> }

const styles = StyleSheet.create({
  app: { flex: 1, backgroundColor: c.bg },
  splash: { backgroundColor: c.dark },
  page: { flex: 1 },
  tabs: { flexDirection: 'row', justifyContent: 'space-evenly', gap: 4, paddingHorizontal: 10,
    paddingVertical: 7, borderTopWidth: 1, borderColor: c.line, backgroundColor: c.white },
  tab: { flex: 1, minHeight: 51, paddingVertical: 4, alignItems: 'center', justifyContent: 'center', gap: 3, borderRadius: 13 },
  tabActive: { backgroundColor: c.paleBlue },
  tabLabel: { fontSize: 11, fontWeight: '700', textAlign: 'center', color: c.muted },
})
