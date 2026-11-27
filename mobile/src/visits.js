import { useRef, useState } from 'react'
import { Alert, Platform, Text, View } from 'react-native'
import * as Crypto from 'expo-crypto'
import Constants from 'expo-constants'
import { ArrowRight, Building2, CalendarDays, Check, CircleDollarSign, Clock, ShieldCheck, Stethoscope } from './icons'
import { ApiError, api, getSecure, putSecure } from './api'
import { dateTime, useAction, useData, usePage } from './data'
import { Button, Card, Chip, Copy, Empty, Header, Notice, Pager, Result, Row, Screen, Section, s } from './ui'

const statuses = { confirmed: 'Confirmed', cancelled: 'Cancelled', completed: 'Completed', no_show: 'No-show' }
const runningInGo = Constants.executionEnvironment === 'storeClient'
const dayLabel = (value, zone) => dateTime(value, zone, { hour: undefined, minute: undefined, year: 'numeric' })

export function Slots({ doctor, clinic, go, back }) {
  const [offset, setOffset] = useState(0)
  const [day, setDay] = useState(null)
  const [selected, setSelected] = useState(null)
  const slots = usePage(`/patient-mobile/doctors/${doctor.id}/slots`, { days: 14 }, offset, 20)
  return <Screen footer={<>
    <Text style={s.note} accessibilityLiveRegion="polite">{selected ? dateTime(selected.starts_at, clinic.timezone) : 'Select an available time to continue.'}</Text>
    <Button icon={ArrowRight} disabled={!selected} onPress={() => go('review', { doctor, clinic, slot: selected })}>Next: Review appointment</Button>
  </>}><Header title="Choose a time" subtitle={doctor.display_name} back={back} />
    <Row title={clinic.name} subtitle={`Times shown in ${clinic.timezone}`} icon={Building2} />
    <Section title="Availability · Next 14 days">
      <Result resource={slots}>{page => {
        const byDay = new Map()
        for (const slot of page.items) {
          const label = dayLabel(slot.starts_at, clinic.timezone)
          if (!byDay.has(label)) byDay.set(label, [])
          byDay.get(label).push(slot)
        }
        const activeDay = byDay.has(day) ? day : byDay.keys().next().value
        return <>
          {activeDay ? <>
            <Section title="Select a date"><View style={s.wrap}>
              {[...byDay.keys()].map(label => <Chip key={label} selected={label === activeDay}
                onPress={() => { if (label !== activeDay) setSelected(null); setDay(label) }}>{label}</Chip>)}
            </View></Section>
            <Section title="Available times">{byDay.get(activeDay).map(slot => {
              const checked = selected?.schedule_id === slot.schedule_id && selected?.starts_at === slot.starts_at
              return <Row key={slot.schedule_id + slot.starts_at} icon={CalendarDays} title={dateTime(slot.starts_at, clinic.timezone)}
                selected={checked} subtitle="30-minute appointment" onPress={() => setSelected(slot)}
                accessory={<Chip>{checked ? 'Selected' : 'Choose'}</Chip>} />
            })}</Section>
          </> : <Empty title="No available times" detail="Check again later or choose a different doctor." icon={Clock} />}
          <Pager page={page} setOffset={setOffset} previousLabel="Earlier times" nextLabel="More times" />
        </>
      }}</Result>
    </Section>
  </Screen>
}

export function BookingReview({ doctor, clinic, slot, profile, go, back }) {
  const permissions = usePage('/clinic-permissions', { clinic_id: clinic.id, patient_id: profile.id, active_only: true }, 0, 1)
  const { run, busy, error } = useAction()
  const [lostSlot, setLostSlot] = useState(false)
  const lock = useRef(false)
  const confirm = () => {
    if (lock.current || lostSlot) return
    lock.current = true
    return run(async () => {
      try {
        const item = await api('/appointments', { method: 'POST', data: slot })
        go('confirmation', { item, doctor, clinic }, true)
      } catch (cause) {
        if (cause.code === 'clinic_permission_required') permissions.reload()
        if (cause.code === 'appointment_conflict' || cause.code === 'invalid_appointment_time') setLostSlot(true)
        if (!cause.status) throw new ApiError('We couldn’t confirm the booking result. Check your appointment history before retrying.')
        throw cause
      } finally { lock.current = false }
    })
  }
  return <Screen><Header title="Review appointment" subtitle="Confirm your visit details" back={busy ? undefined : back} />
    <Card><VisitDetails item={slot} doctor={doctor} clinic={clinic} /></Card>
    <Notice>{error}</Notice>
    {lostSlot ? <Button onPress={back}>Choose another time</Button> : <Result resource={permissions} label="Checking clinic access…">{page => page.items.length ? <>
      <Row icon={ShieldCheck} title="Clinic access is active" subtitle={`Access ends ${dateTime(page.items[0].expires_at, clinic.timezone)}`} />
      <Button busy={busy} icon={Check} onPress={confirm}>Confirm booking</Button>
    </> : <Card><Text style={s.h2}>Get booking access</Text><Copy>₹100 unlocks booking at {clinic.name} for 15 days once your payment is verified. After payment, return to confirm your appointment.</Copy>
      {runningInGo && <Copy>To pay with Razorpay, open MediConnect AI in a development build.</Copy>}
      <Button icon={CircleDollarSign} onPress={() => go('payment', { doctor, clinic, slot })}>Continue to payment</Button>
    </Card>}</Result>}
    <Button kind="secondary" disabled={busy} onPress={() => go('appointments')}>View appointment history</Button>
  </Screen>
}

async function openCheckout(options) {
  if (runningInGo) throw new ApiError('Razorpay checkout is available in a MediConnect development build.')
  let provider
  try { provider = (await import('react-native-razorpay')).default }
  catch { throw new ApiError('Razorpay checkout is unavailable in this app build.') }
  try { return await provider.open(options) }
  catch { throw new ApiError('Checkout was closed or interrupted. If you paid, check your payment status before retrying.') }
}

export function Payment({ clinic, profile, back }) {
  const requestKey = `mediconnect.checkout.${profile.id}.${clinic.id}`
  const pendingKey = `mediconnect.verify.${profile.id}.${clinic.id}`
  const [verified, setVerified] = useState(null)
  const [confirming, setConfirming] = useState(false)
  const lock = useRef(false)
  const { run, busy, error } = useAction()
  const unlock = async permission => {
    await Promise.all([putSecure(requestKey, null), putSecure(pendingKey, null)]).catch(() => null)
    if (permission.clinic_id !== clinic.id || Date.parse(permission.expires_at) <= Date.now()) {
      throw new ApiError('This payment no longer grants access at this clinic. Start a new checkout.')
    }
    setVerified(permission)
  }
  const check = async () => {
    const response = await api(`/clinic-permissions?clinic_id=${clinic.id}&patient_id=${profile.id}&active_only=true&limit=1`)
    if (response.items.length) {
      await unlock(response.items[0])
      return true
    }
    const pending = await getSecure(pendingKey)
    if (pending) {
      const permission = await api('/payments/verify', { method: 'POST', data: JSON.parse(pending) })
      await unlock(permission)
      return true
    }
    return false
  }
  const attempt = pay => {
    if (lock.current) return
    lock.current = true
    return run(async () => {
      try {
        if (await check()) return
        if (!pay) {
          setConfirming(true)
          return
        }
        if (runningInGo) throw new ApiError('Pay with Razorpay using a MediConnect development build.')
        let id = await getSecure(requestKey)
        if (!id) { id = Crypto.randomUUID(); await putSecure(requestKey, id) }
        const order = await api('/payments/orders', { method: 'POST', data: { clinic_id: clinic.id, checkout_request_id: id } })
        if (order.payment.status === 'verified') {
          if (await check()) return
          await putSecure(requestKey, null)
          throw new ApiError('This order was already paid and its access has expired. Start a new checkout.')
        }
        const paid = await openCheckout({
          name: 'MediConnect AI', description: '15-day clinic booking access', key: order.razorpay_key_id,
          amount: order.payment.amount_paise, currency: order.payment.currency, order_id: order.payment.razorpay_order_id,
          theme: { color: '#1555C4' },
        })
        const data = { razorpay_order_id: paid?.razorpay_order_id, razorpay_payment_id: paid?.razorpay_payment_id, razorpay_signature: paid?.razorpay_signature }
        if (data.razorpay_order_id !== order.payment.razorpay_order_id || !data.razorpay_payment_id || !data.razorpay_signature) {
          throw new ApiError('Checkout verification is pending. Check your payment status again.')
        }
        await putSecure(pendingKey, JSON.stringify(data)).catch(() => null)
        await unlock(await api('/payments/verify', { method: 'POST', data }))
      } finally { lock.current = false }
    })
  }
  return <Screen><Header title="Clinic access" subtitle={clinic.name} back={busy ? undefined : back} />
    <Card><Text style={s.title}>₹100</Text><Text style={s.h2}>15 days of booking access</Text><Copy>Access applies only to {clinic.name}. Your appointment is confirmed separately after payment verification.</Copy></Card>
    <Notice>{error}</Notice>
    {verified ? <><Row title="Payment verified" subtitle={`Access ends ${dateTime(verified.expires_at, clinic.timezone)}`} icon={Check} /><Button onPress={back}>Return to booking</Button></> :
      <>{confirming && <Card><Copy>No active booking access has been verified yet. If you paid, check again before opening another checkout.</Copy></Card>}
        <Button busy={busy} icon={CircleDollarSign} onPress={() => attempt(true)}>Pay with Razorpay</Button>
        <Button disabled={busy} kind="secondary" onPress={() => attempt(false)}>Check payment status</Button>
        {runningInGo && <Copy>Razorpay requires the MediConnect development build on {Platform.OS === 'ios' ? 'iOS' : 'Android'}.</Copy>}</>}
  </Screen>
}

function VisitDetails({ item, doctor, clinic }) {
  return <><Row title={doctor?.display_name || 'Doctor visit'} icon={Stethoscope} />
    <Row title={clinic?.name || 'Clinic'} icon={Building2} />
    <Row title={dateTime(item.starts_at, clinic?.timezone)} subtitle={clinic?.timezone} icon={CalendarDays} /></>
}

export function Confirmation({ item, doctor, clinic, go }) {
  return <Screen><Header title="Appointment confirmed" subtitle="Your booking is complete" />
    <Card><VisitDetails item={item} doctor={doctor} clinic={clinic} /></Card>
    <Button icon={ArrowRight} onPress={() => go('appointments')}>Go to my appointments</Button>
  </Screen>
}

export function Appointments({ profile, go, back }) {
  const [offset, setOffset] = useState(0)
  const [status, setStatus] = useState('')
  const visit = usePage('/appointments', { patient_id: profile.id, status }, offset)
  return <Screen><Header title="My appointments" subtitle="Upcoming and past visits" back={back} />
    <View style={s.wrap}>{['', ...Object.keys(statuses)].map(id => <Chip key={id || 'all'} selected={id === status}
      onPress={() => { setStatus(id); setOffset(0) }}>{statuses[id] || 'All'}</Chip>)}</View>
    <Result resource={visit}>{page => <>
      {!page.items.length && <Empty title="No appointments here" detail="Booked visits appear in your appointment history." icon={CalendarDays} />}
      {page.items.map(item => <AppointmentRow item={item} key={item.id} go={go} />)}
      <Pager page={page} setOffset={setOffset} />
    </>}</Result>
  </Screen>
}

function AppointmentRow({ item, go }) {
  const doctor = useData(`/doctors/${item.doctor_id}`)
  const clinic = useData(`/clinics/${item.clinic_id}`)
  return <Row title={doctor.value?.display_name || 'Clinic visit'} subtitle={dateTime(item.starts_at, clinic.value?.timezone)}
    icon={CalendarDays} accessory={<Chip>{statuses[item.status] || item.status}</Chip>}
    onPress={() => go('appointment', { item })} />
}

export function AppointmentDetails({ item, back }) {
  const [current, setCurrent] = useState(item)
  const latest = useData(`/appointments/${item.id}`)
  const doctor = useData(`/doctors/${item.doctor_id}`)
  const clinic = useData(`/clinics/${item.clinic_id}`)
  const { run, busy, error } = useAction()
  const appointment = current.status !== item.status ? current : latest.value || current
  const cancel = () => Alert.alert('Cancel this appointment?', 'Your appointment time will be released to other patients.', [
    { text: 'Keep appointment', style: 'cancel' }, { text: 'Cancel appointment', style: 'destructive', onPress: () =>
      run(async () => setCurrent(await api(`/appointments/${item.id}/cancel`, { method: 'POST' }))) },
  ])
  return <Screen><Header title="Appointment details" subtitle={statuses[appointment.status] || appointment.status} back={back} />
    <Card><VisitDetails item={appointment} doctor={doctor.value} clinic={clinic.value} /></Card>
    <Notice>{error}</Notice>
    {latest.status === 'error' && <Notice retry={latest.reload}>{latest.error}</Notice>}
    {appointment.status === 'confirmed' && Date.parse(appointment.starts_at) > Date.now() &&
      <Button kind="danger" busy={busy} onPress={cancel}>Cancel appointment</Button>}
  </Screen>
}
