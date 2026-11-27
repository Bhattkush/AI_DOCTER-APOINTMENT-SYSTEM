import { useState } from 'react'
import { Linking, Platform, RefreshControl, Text } from 'react-native'
import Constants from 'expo-constants'
import { Bell, ClipboardList, FileHeart, LockKeyhole, LogOut, UserRound } from './icons'
import { ApiError, api, getSecure, putSecure } from './api'
import { dateTime, useAction, usePage } from './data'
import { Button, Card, Chip, Copy, Empty, Field, Header, Notice, Pager, Result, Row, Screen, Section, s } from './ui'

const pushStorage = 'mediconnect.patient.push'
export const isExpoGo = Constants.executionEnvironment === 'storeClient'
const pushSupported = !isExpoGo

export async function disablePush() {
  const token = await getSecure(pushStorage)
  if (!token) return
  await api('/patient-mobile/push-device', { method: 'DELETE', data: { expo_token: token } })
  await putSecure(pushStorage, null)
}

async function enablePush() {
  if (!pushSupported) throw new ApiError('Push notifications require a MediConnect development build.')
  const projectId = Constants.easConfig?.projectId || Constants.expoConfig?.extra?.eas?.projectId
    || process.env.EXPO_PUBLIC_EAS_PROJECT_ID
  if (!projectId) throw new ApiError('Expo push credentials have not been configured for this build.')
  const notifications = await import('expo-notifications')
  if (Platform.OS === 'android') {
    await notifications.setNotificationChannelAsync('updates', {
      name: 'Care updates', importance: notifications.AndroidImportance.DEFAULT,
    })
  }
  const status = await notifications.getPermissionsAsync()
  const granted = status.granted || (await notifications.requestPermissionsAsync()).granted
  if (!granted) throw new ApiError('Allow notifications in your device’s settings to receive alerts.')
  let token
  try { token = (await notifications.getExpoPushTokenAsync({ projectId })).data }
  catch { throw new ApiError('Couldn’t register this device for push notifications.') }
  await api('/patient-mobile/push-device', { method: 'PUT', data: { expo_token: token } })
  await putSecure(pushStorage, token)
}

export async function pushNavigation(onOpen, onReceive) {
  if (isExpoGo) return () => {}
  const notifications = await import('expo-notifications')
  notifications.setNotificationHandler({
    handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: false, shouldSetBadge: false }),
  })
  const onResponse = response => {
    if (response.notification.request.content.data?.screen === 'notifications') onOpen()
  }
  const subscription = notifications.addNotificationResponseReceivedListener(onResponse)
  const incoming = notifications.addNotificationReceivedListener(onReceive)
  const initial = notifications.getLastNotificationResponse()
  if (initial) { onResponse(initial); notifications.clearLastNotificationResponse() }
  return () => { subscription.remove(); incoming.remove() }
}

export function Inbox({ back, updateUnread }) {
  const [offset, setOffset] = useState(0)
  const [opened, setOpened] = useState({})
  const inbox = usePage('/notifications', {}, offset)
  const { run, busy, error } = useAction()
  const mark = item => run(async () => {
    if (item.read_at || opened[item.id]) return
    await api(`/notifications/${item.id}/read`, { method: 'POST' })
    setOpened(current => ({ ...current, [item.id]: true }))
    updateUnread()
  })
  return <Screen refreshControl={<RefreshControl refreshing={inbox.status === 'loading'} onRefresh={inbox.reload} />}>
    <Header title="Notifications" subtitle="Updates from MediConnect AI" back={back} /><Notice>{error}</Notice>
    <Result resource={inbox}>{page => <>
      {!page.items.length && <Empty title="You’re all caught up" detail="Appointment and clinic updates appear here." icon={Bell} />}
      {page.items.map(item => {
        const read = item.read_at || opened[item.id]
        return <Row key={item.id} title={item.message} subtitle={dateTime(item.created_at)} icon={Bell}
          accessory={<Chip>{read ? 'Read' : 'Mark read'}</Chip>} onPress={!read && !busy ? () => mark(item) : undefined} />
      })}
      <Pager page={page} setOffset={setOffset} />
    </>}</Result>
  </Screen>
}

const recordTypes = {
  prescriptions: { label: 'Prescriptions', item: 'Digital prescription', icon: ClipboardList },
  'medical-records': { label: 'Medical records', item: 'Medical record', icon: FileHeart },
}

export function Records({ profile, go, back }) {
  const [kind, setKind] = useState('prescriptions')
  const [offset, setOffset] = useState(0)
  const records = usePage(`/${kind}`, { patient_id: profile.id }, offset)
  const { icon: Icon, label, item: fallback } = recordTypes[kind]
  return <Screen><Header title="Health records" subtitle="Your personal care documents" back={back} />
    <Section title="Documents">
      {Object.entries(recordTypes).map(([key, type]) => <Chip key={key} selected={key === kind} onPress={() => { setKind(key); setOffset(0) }}>{type.label}</Chip>)}
    </Section>
    <Section title={label}><Result resource={records}>{page => <>
      {!page.items.length && <Empty title={`No ${label.toLowerCase()} yet`} detail="Your doctor’s published documents appear here." icon={Icon} />}
      {page.items.map(item => <Row key={item.id} title={item.title || fallback}
        subtitle={dateTime(item.created_at, undefined, { hour: undefined, minute: undefined, year: 'numeric' })}
        icon={Icon} onPress={() => go('record', { item, kind })} />)}
      <Pager page={page} setOffset={setOffset} />
    </>}</Result></Section>
  </Screen>
}

export function RecordDetails({ item, kind, back }) {
  const prescription = kind === 'prescriptions'
  const content = prescription ? item.instructions : item.notes
  return <Screen><Header title={item.title || recordTypes[kind].item} subtitle={recordTypes[kind].label} back={back} />
    <Card><Text style={s.h2}>{prescription ? 'Instructions from your doctor' : 'Clinical notes'}</Text>
      {content ? <Text style={s.copy} selectable>{content}</Text> : <Copy>No written notes available.</Copy>}
      <Copy>{dateTime(item.created_at)}</Copy>
    </Card>
    {!prescription && item.storage_object_path && <Copy>Ask your clinic for a copy of the attached document.</Copy>}
  </Screen>
}

export function Settings({ account, profile, go, onSignOut, back }) {
  const { run, busy, error } = useAction()
  const [result, setResult] = useState('')
  const updatePush = enabled => run(async () => {
    setResult('')
    await (enabled ? enablePush() : disablePush())
    setResult(enabled ? 'Push alerts enabled for this device.' : 'Push alerts disabled for this device.')
  })
  return <Screen><Header title="Settings" subtitle="Manage your patient account" back={back} />
    <Section title="Account"><Row title={profile.display_name} subtitle={account.email} icon={UserRound} onPress={() => go('profile')} />
      <Row title="Change password" subtitle="Manage your account security" icon={LockKeyhole} onPress={() => go('password')} />
    </Section>
    <Section title="Push notifications"><Card><Copy>Get a private alert when an appointment changes. Open MediConnect AI to see its details.</Copy>
      {!pushSupported && <Copy>Remote push requires the MediConnect development build.</Copy>}
      <Button kind="secondary" disabled={busy || !pushSupported} onPress={() => updatePush(true)}>Enable push alerts</Button>
      <Button kind="secondary" disabled={busy || !pushSupported} onPress={() => updatePush(false)}>Disable push alerts</Button>
      <Button kind="secondary" disabled={busy} onPress={() => run(() => Linking.openSettings())}>Open device settings</Button>
      {!!result && <Text style={s.note} accessibilityLiveRegion="polite">{result}</Text>}
    </Card></Section>
    <Notice>{error}</Notice>
    <Button kind="danger" busy={busy} icon={LogOut} onPress={() => run(onSignOut)}>Sign out</Button>
  </Screen>
}

export function Password({ back }) {
  const [current, setCurrent] = useState('')
  const [password, setPassword] = useState('')
  const [repeat, setRepeat] = useState('')
  const [saved, setSaved] = useState(false)
  const { run, busy, error, setError } = useAction()
  const update = () => {
    if (!current || password.length < 8) return setError('Enter your current password and at least eight characters for the new one.')
    if (password !== repeat) return setError('The new passwords do not match.')
    return run(async () => {
      await api('/auth/password', { method: 'PUT', data: { current_password: current, new_password: password } })
      setCurrent(''); setPassword(''); setRepeat(''); setSaved(true)
    })
  }
  return <Screen><Header title="Change password" subtitle="Account security" back={back} />
    {saved ? <Card><Copy>Password updated.</Copy><Button onPress={back}>Back to settings</Button></Card> : <Card>
      <Field label="Current password" autoComplete="current-password" secureTextEntry value={current} onChangeText={setCurrent} maxLength={256} />
      <Field label="New password" autoComplete="new-password" secureTextEntry value={password} onChangeText={setPassword} maxLength={256} />
      <Field label="Confirm new password" autoComplete="new-password" secureTextEntry value={repeat} onChangeText={setRepeat} maxLength={256} />
      <Notice>{error}</Notice><Button busy={busy} onPress={update}>Update password</Button>
    </Card>}
  </Screen>
}
