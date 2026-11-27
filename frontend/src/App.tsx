import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'
import { Shell, roleViews } from './components/Shell'
import type { View } from './components/Shell'
import { SignIn } from './components/SignIn'
import { AccountAccess } from './components/AccountAccess'
import { Button, Centered, Empty, ErrorState, Loading, Panel } from './components/ui'
import { ApiError, api, signedIn, signOut, subscribeSession } from './lib/api'
import { validTimezone } from './lib/dates'
import type { Account, Clinic, StaffRole, Workspace } from './lib/types'
import { roleLabels } from './lib/types'
import { useEndpoint, useResource } from './lib/useResource'
import { Overview } from './pages/Overview'
import { Calendar } from './pages/Calendar'
import { Clinics, Doctors, Specializations } from './pages/Catalog'
import { MedicalRecords, Patients, Prescriptions } from './pages/Care'
import { Payments } from './pages/Payments'
import { StaffAccounts } from './pages/StaffAccounts'
import { ClinicStaffPage, Settings, Subscriptions } from './pages/Administration'
import { ToastProvider } from './components/Toast'

const roleOrder: StaffRole[] = ['super_admin', 'clinic_admin', 'doctor', 'staff']

function subscribeHash(callback: () => void) {
  window.addEventListener('hashchange', callback)
  return () => window.removeEventListener('hashchange', callback)
}

function WorkspacePage({ view, workspace, account, selectedPatient, reloadClinics }: { view: View; workspace: Workspace; account: Account; selectedPatient?: string; reloadClinics: () => void }) {
  switch (view) {
    case 'calendar': return <Calendar workspace={workspace} />
    case 'doctors': return <Doctors workspace={workspace} />
    case 'patients': return <Patients workspace={workspace} selectedId={selectedPatient} />
    case 'prescriptions': return <Prescriptions workspace={workspace} />
    case 'payments': return <Payments workspace={workspace} />
    case 'clinics': return <Clinics workspace={workspace} onChanged={reloadClinics} />
    case 'staff': return <StaffAccounts />
    case 'clinic-staff': return <ClinicStaffPage workspace={workspace} />
    case 'medical-records': return <MedicalRecords workspace={workspace} />
    case 'subscriptions': return <Subscriptions workspace={workspace} />
    case 'reports': return <Overview workspace={workspace} report />
    case 'settings': return <Settings workspace={workspace} account={account} />
    case 'specializations': return <Specializations />
    default: return <Overview workspace={workspace} />
  }
}

function Portal({ account, roles }: { account: Account; roles: StaffRole[] }) {
  const [role, setRole] = useState(roles[0])
  const [selection, setSelection] = useState<Record<string, string>>({})
  const hash = useSyncExternalStore(subscribeHash, () => window.location.hash.slice(1))
  const [route, parameters] = hash.split('?', 2)
  const view: View = roleViews[role].includes(route as View) ? route as View : 'overview'
  const patient = view === 'patients' ? new URLSearchParams(parameters).get('patient') : null
  const selectedPatient = patient && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(patient) ? patient : undefined
  const memberships = (account.memberships || []).filter(member => member.role === role && (role !== 'doctor' || member.doctor_id))
  const scopeKey = [...new Set(memberships.map(member => member.clinic_id))].sort().join(',')
  const loadClinics = useCallback(async (signal: AbortSignal) => {
    const items = await Promise.all(scopeKey.split(',').filter(Boolean).map(async id => {
      try { return await api<Clinic>(`/clinics/${id}`, { signal }) }
      catch (error) { if (error instanceof ApiError && error.status === 404) return null; throw error }
    }))
    return items.filter((clinic): clinic is Clinic => clinic !== null).sort((a, b) => a.name.localeCompare(b.name))
  }, [scopeKey])
  const clinicRows = useResource(loadClinics)
  const clinics = clinicRows.state.status === 'ready' ? clinicRows.state.data : []
  const clinic = role === 'super_admin' ? null : clinics.find(item => item.id === selection[role]) || clinics[0] || null
  const workspace: Workspace = { role, clinic, timezone: validTimezone(clinic?.timezone), doctorId: memberships.find(item => item.clinic_id === clinic?.id)?.doctor_id || undefined }

  useEffect(() => { document.title = `${roleLabels[role]} | MediConnect AI` }, [role])
  useEffect(() => { window.scrollTo(0, 0) }, [view, clinic?.id])

  return <Shell account={account} workspace={workspace} roles={roles} clinics={clinics} view={view}
    onRole={value => { setRole(value); window.location.hash = 'overview' }}
    onClinic={id => setSelection(value => ({ ...value, [role]: id }))}>
    {role === 'super_admin' || clinic || view === 'settings' ? <WorkspacePage key={`${role}-${clinic?.id}-${view}`} view={view} workspace={workspace} account={account} selectedPatient={selectedPatient} reloadClinics={clinicRows.retry} />
      : clinicRows.state.status === 'loading' ? <Loading label="Loading clinic workspace" />
      : clinicRows.state.status === 'error' ? <ErrorState message={clinicRows.state.message} retry={clinicRows.retry} />
      : <Panel title="Clinic access"><Empty title="No clinic assigned" detail="Ask your administrator to assign an active clinic membership to this staff account." /></Panel>}
  </Shell>
}

function StaffGate() {
  const { state, retry } = useEndpoint<Account>('/auth/me')
  if (state.status === 'loading') return <Centered><Loading label="Opening your workspace" /></Centered>
  if (state.status === 'error') return <Centered><ErrorState message={state.message} retry={retry} /><Button variant="secondary" onClick={() => void signOut()}>Sign out</Button></Centered>
  const roles = roleOrder.filter(role => state.data.roles.includes(role) &&
    (role === 'super_admin' || state.data.memberships.some(member => member.role === role && (role !== 'doctor' || member.doctor_id))))
  if (!roles.length) return <Centered><Empty title="Staff access required" detail="Doctor applicants receive access after approval and clinic assignment. Patients sign in through the mobile app." action={<Button onClick={() => void signOut()}>Use a different account</Button>} /></Centered>
  return <Portal account={state.data} roles={roles} />
}

export default function App() {
  const authenticated = useSyncExternalStore(subscribeSession, signedIn)
  const hash = useSyncExternalStore(subscribeHash, () => window.location.hash.slice(1))
  const [route, params] = hash.split('?', 2)
  useEffect(() => {
    const callback = new URLSearchParams(hash)
    if (!callback.has('access_token') && !callback.has('refresh_token')) return
    window.history.replaceState(null, '', callback.get('type') === 'recovery' ? '#reset-password' : '#signin')
    window.dispatchEvent(new Event('hashchange'))
  }, [hash])
  if (route === 'doctor-registration' || route === 'forgot-password' || route === 'reset-password') {
    return <AccountAccess key={route} mode={route} token={new URLSearchParams(params).get('token_hash') || ''} />
  }
  return <ToastProvider>{authenticated ? <StaffGate /> : <SignIn />}</ToastProvider>
}
