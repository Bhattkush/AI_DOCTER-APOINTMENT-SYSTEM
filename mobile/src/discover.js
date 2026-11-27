import { useState } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { ArrowRight, Bell, Building2, CalendarDays, FileHeart, Mic, Search, ShieldCheck, Stethoscope } from './icons'
import { dateTime, useData, usePage } from './data'
import { Brand, Button, Card, Chip, Copy, Empty, Field, Header, IconButton, Pager, Result, Row, Screen, Section, c, s } from './ui'

export function Home({ profile, go, unread }) {
  const [now] = useState(() => new Date().toISOString())
  const next = usePage('/appointments', { patient_id: profile.id, starts_from: now, status: 'confirmed', sort: 'earliest' }, 0, 1)
  return <Screen>
    <View style={styles.top}><Brand /><IconButton icon={Bell} label={unread ? 'Notifications, unread updates' : 'Notifications'} onPress={() => go('notifications')} /></View>
    <Header title={`Hi, ${profile.display_name.split(/\s+/)[0]}`} subtitle="Your care dashboard" />
    <View style={styles.hero}>
      <View style={styles.ring} /><View style={styles.ringSmall} />
      <View style={styles.heroIcon}><Stethoscope color="#A8F4E3" size={23} /></View>
      <Text accessibilityRole="header" style={styles.heroTitle}>Find the right care</Text>
      <Text style={styles.heroCopy}>Browse doctors and clinics and book a visit that fits your day.</Text>
      <Pressable accessibilityRole="button" onPress={() => go('find', { type: 'doctors' })} style={styles.heroButton}><Text style={styles.heroButtonText}>Find a doctor</Text><ArrowRight size={18} color={c.dark} /></Pressable>
    </View>
    <Section title="Shortcuts"><View style={s.stack}>
      <Row icon={Building2} title="Find a clinic" subtitle="Explore clinics and their doctors" onPress={() => go('find', { type: 'clinics' })} />
      <Row icon={Mic} title="Voice assistant" subtitle="Search for care by speaking" onPress={() => go('voice')} />
      <Row icon={FileHeart} title="My health records" subtitle="View prescriptions and clinical notes" onPress={() => go('records')} />
    </View></Section>
    <Section title="Next appointment" action={() => go('appointments')}>
      <Result resource={next}>{page => page.items.length ? <HomeAppointment item={page.items[0]} go={go} /> : <Empty title="No upcoming appointments" detail="Confirmed appointments appear here." icon={CalendarDays} />}</Result>
    </Section>
  </Screen>
}

function HomeAppointment({ item, go }) {
  const doctor = useData(`/doctors/${item.doctor_id}`)
  const clinic = useData(`/clinics/${item.clinic_id}`)
  return <Row title={doctor.value?.display_name || 'Upcoming visit'} subtitle={dateTime(item.starts_at, clinic.value?.timezone)} icon={CalendarDays}
    onPress={() => go('appointment', { item })} />
}

export function Directory({ params, go, back }) {
  const [type, setType] = useState(params.type || 'doctors')
  const [typed, setTyped] = useState(params.term || '')
  const [term, setTerm] = useState(params.term || '')
  const [offset, setOffset] = useState(0)
  const [specialization, setSpecialization] = useState(params.specialization || null)
  const directory = usePage(`/${type}`, {
    is_active: true, q: term, clinic_id: params.clinic?.id, specialization_id: type === 'doctors' ? specialization : null,
  }, offset)
  const specialties = useData(type === 'doctors' ? '/specializations?limit=25' : null)
  const Icon = type === 'doctors' ? Stethoscope : Building2
  const search = () => { setTerm(typed.trim()); setOffset(0) }
  return <Screen><Header title={params.clinic?.name || 'Find care'} subtitle={params.clinic ? 'Doctors at this clinic' : 'Doctors and clinics'} back={back} />
    {!params.clinic && <View style={s.wrap}>
      {['doctors', 'clinics'].map(option => <Chip key={option} selected={option === type} onPress={() => {
        setType(option); setTerm(''); setTyped(''); setOffset(0); setSpecialization(null)
      }}>{option === 'doctors' ? 'Doctors' : 'Clinics'}</Chip>)}
    </View>}
    <Card><Field label={type === 'doctors' ? 'Doctor name' : 'Clinic name'} value={typed} onChangeText={setTyped}
      maxLength={100} autoCapitalize="words" returnKeyType="search" onSubmitEditing={search} placeholder={type === 'doctors' ? 'Search doctors' : 'Search clinics'} />
      <Button icon={Search} onPress={search}>Search</Button>
      {!!term && <Button kind="secondary" onPress={() => { setTyped(''); setTerm(''); setOffset(0) }}>Clear search</Button>}
    </Card>
    {type === 'doctors' && <Section title="Specialty"><Result resource={specialties}>{page => <View style={s.wrap}>
      <Chip selected={!specialization} onPress={() => { setSpecialization(null); setOffset(0) }}>All specialties</Chip>
      {page.items.map(item => <Chip key={item.id} selected={item.id === specialization} onPress={() => { setSpecialization(item.id); setOffset(0) }}>{item.name}</Chip>)}
    </View>}</Result></Section>}
    <Section title={term ? 'Search results' : type === 'doctors' ? 'Doctors' : 'Clinics'}>
      <Result resource={directory}>{page => <>
        {!page.items.length && <Empty title={`No ${type} found`} detail="Try a different name or clear your filters." icon={Icon} />}
        {page.items.map(item => <Row key={item.id} title={item.display_name || item.name} icon={Icon}
          subtitle={type === 'clinics' ? 'View doctors at this clinic' : (specialties.value?.items.find(specialty => specialty.id === item.specialization_id)?.name || 'View profile and availability')}
          onPress={() => type === 'doctors' ? go('doctor', { doctor: item }) : go('find', { type: 'doctors', clinic: item })} />)}
        <Pager page={page} setOffset={setOffset} />
      </>}</Result>
    </Section>
  </Screen>
}

export function DoctorProfile({ doctor, go, back }) {
  const clinic = useData(`/clinics/${doctor.clinic_id}`)
  const specialty = useData(doctor.specialization_id ? `/specializations/${doctor.specialization_id}` : null)
  return <Screen><Header title={doctor.display_name} subtitle="Doctor profile" back={back} />
    <Card><View style={s.tile}><Stethoscope color={c.teal} size={24} /></View>
      <Result resource={specialty}>{item => <Text style={s.h2}>{item.name}</Text>}</Result>
      <Result resource={clinic}>{item => <><Row title={item.name} subtitle={item.timezone} icon={Building2} />
        <Button icon={CalendarDays} onPress={() => go('slots', { doctor, clinic: item })}>See available times</Button>
      </>}</Result>
    </Card>
    <Row title="Clinic booking access" subtitle="If needed, ₹100 grants 15 days of booking access at this clinic after payment verification." icon={ShieldCheck} />
  </Screen>
}

const styles = StyleSheet.create({
  top: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between', gap: 8 },
  hero: { backgroundColor: c.dark, borderRadius: 28, gap: 11, overflow: 'hidden', padding: 21, alignItems: 'flex-start' },
  ring: { width: 212, height: 212, borderRadius: 106, borderWidth: 1, borderColor: '#365D73', position: 'absolute', top: -53, right: -88 },
  ringSmall: { width: 170, height: 170, borderRadius: 85, borderWidth: 1, borderColor: '#3F6D81', position: 'absolute', top: -31, right: -68 },
  heroIcon: { backgroundColor: '#254E63', borderRadius: 15, width: 45, height: 45, alignItems: 'center', justifyContent: 'center' },
  heroTitle: { color: c.white, fontSize: 28, fontWeight: '800', letterSpacing: -0.5 },
  heroCopy: { color: '#DBE9F0', fontSize: 15, lineHeight: 22, maxWidth: 340 },
  heroButton: { minHeight: 47, flexDirection: 'row', gap: 8, alignItems: 'center', backgroundColor: '#E1F9F3', borderRadius: 14, padding: 12, marginTop: 3 },
  heroButtonText: { color: c.dark, fontSize: 15, fontWeight: '700' },
})
