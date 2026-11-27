import { KeyRound, Pencil, Plus } from 'lucide-react'
import { useCallback, useState } from 'react'
import { ThemeOptions } from '../components/PortalChrome'
import { ContactField, StaffDetailsFields, readStaffDetails } from '../components/StaffFields'
import type { StaffDetails } from '../components/StaffFields'
import { Badge, Button, Empty, Field, FormDialog, IconButton, PageHeading, Panel, Pager, Result, Table } from '../components/ui'
import { ApiError, allPages, pathFor, write } from '../lib/api'
import { dateLabel } from '../lib/dates'
import { roleLabels } from '../lib/types'
import type { Account, Clinic, ClinicStaff, Page, Subscription, SubscriptionStatus, Workspace } from '../lib/types'
import { useEndpoint, useResource } from '../lib/useResource'

const subscriptionStatuses: { value: SubscriptionStatus; label: string }[] = [
  { value: 'trialing', label: 'Trialing' }, { value: 'active', label: 'Active' },
  { value: 'past_due', label: 'Past due' }, { value: 'cancelled', label: 'Cancelled' }, { value: 'expired', label: 'Expired' },
]

function deviceTime(value: string | undefined) {
  if (!value) return undefined
  const time = new Date(value)
  return new Date(time.getTime() - time.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
}

export function Subscriptions({ workspace }: { workspace: Workspace }) {
  const [status, setStatus] = useState('')
  const [clinicId, setClinicId] = useState('')
  const [offset, setOffset] = useState(0)
  const [edit, setEdit] = useState<Subscription | 'new' | null>(null)
  const record = edit === 'new' ? null : edit
  const clinics = useResource(useCallback((signal: AbortSignal) => allPages<Clinic>('/clinics', {}, signal), []))
  const rows = useEndpoint<Page<Subscription>>(pathFor('/subscriptions', { status, clinic_id: clinicId, limit: 15, offset }))
  return <>
    <PageHeading title="Subscriptions" description="Review clinic plans and maintain manual subscription records." />
    <Result state={clinics.state} retry={clinics.retry}>{items => {
      const activeClinics = items.filter(clinic => clinic.is_active)
      return <>
        <div className="dashboard-toolbar"><label className="inline-field"><span>Clinic</span><select value={clinicId} onChange={event => { setClinicId(event.target.value); setOffset(0) }}><option value="">All clinics</option>{items.map(clinic => <option key={clinic.id} value={clinic.id}>{clinic.name}</option>)}</select></label>
          <label className="inline-field"><span>Status</span><select value={status} onChange={event => { setStatus(event.target.value); setOffset(0) }}><option value="">All statuses</option>{subscriptionStatuses.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>
          <Button disabled={!activeClinics.length} onClick={() => setEdit('new')}><Plus size={17} />Add manual plan</Button></div>
        <Panel title="Clinic subscriptions" description="Razorpay-linked records are managed in Razorpay."><Result state={rows.state} retry={rows.retry}>{page => <>
          <Table rows={page.items} label="Subscriptions" empty="No subscriptions match these filters" columns={[
            { title: 'Clinic', render: row => items.find(clinic => clinic.id === row.clinic_id)?.name || 'Clinic' },
            { title: 'Plan', render: row => <div className="record-name"><div><strong>{row.plan_code}</strong><small>{row.razorpay_subscription_id ? 'Razorpay' : 'Manual'}</small></div></div> },
            { title: 'Status', render: row => <Badge value={row.status} /> },
            { title: 'Period end', render: row => dateLabel(row.period_end, workspace.timezone, { year: 'numeric' }) },
            { title: 'Action', render: row => row.razorpay_subscription_id ? <span className="context-line">Razorpay managed</span> : <IconButton label={`Edit plan ${row.plan_code}`} onClick={() => setEdit(row)}><Pencil size={17} /></IconButton> },
          ]} /><Pager page={page} onChange={setOffset} />
        </>}</Result></Panel>
        {edit && <FormDialog title={record ? 'Edit manual plan' : 'Add manual plan'} submitLabel="Save plan" onClose={() => setEdit(null)} onSubmit={async form => {
          const start = new Date(String(form.get('starts_at')))
          const end = new Date(String(form.get('ends_at')))
          if (!Number.isFinite(+start) || !Number.isFinite(+end) || end <= start) throw new ApiError('The end date must follow the start date.')
          const data = { plan_code: String(form.get('plan_code')).trim(), status: String(form.get('status')), starts_at: start.toISOString(), ends_at: end.toISOString() }
          if (record) await write(`/subscriptions/${record.id}`, 'PATCH', data)
          else await write('/subscriptions', 'POST', { ...data, clinic_id: String(form.get('clinic_id')) })
          setOffset(0); rows.retry()
        }}>
          {!record && <Field label="Clinic"><select name="clinic_id" required defaultValue=""><option value="" disabled>Select a clinic</option>{activeClinics.map(clinic => <option key={clinic.id} value={clinic.id}>{clinic.name}</option>)}</select></Field>}
          <Field label="Plan code"><input name="plan_code" defaultValue={record?.plan_code} maxLength={150} required /></Field>
          <Field label="Status"><select name="status" defaultValue={record?.status || 'trialing'}>{subscriptionStatuses.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}</select></Field>
          <Field label="Starts" hint="Times use your device's time zone."><input name="starts_at" type="datetime-local" defaultValue={deviceTime(record?.period_start)} required /></Field>
          <Field label="Ends"><input name="ends_at" type="datetime-local" defaultValue={deviceTime(record?.period_end)} required /></Field>
        </FormDialog>}
      </>
    }}</Result>
  </>
}

export function ClinicStaffPage({ workspace }: { workspace: Workspace }) {
  const [offset, setOffset] = useState(0)
  const [changing, setChanging] = useState<ClinicStaff | null>(null)
  const { state, retry } = useEndpoint<Page<ClinicStaff>>(workspace.clinic ? pathFor(`/clinics/${workspace.clinic.id}/staff`, { limit: 15, offset }) : null)
  return <>
    <PageHeading title="Clinic staff" description={`Review staff assignments and doctor availability at ${workspace.clinic?.name || 'your clinic'}.`} />
    <Panel title="Staff directory"><Result state={state} retry={retry}>{page => <>
      <Table rows={page.items} label="Clinic staff directory" empty="No clinic staff found" columns={[
        { title: 'Staff member', render: row => row.display_name },
        { title: 'Role', render: row => roleLabels[row.role] },
        { title: 'Clinic access', render: row => <Badge value={row.is_active ? 'active' : 'inactive'} /> },
        { title: 'Doctor listing', render: row => row.doctor_id ? <Badge value={row.doctor_active && row.is_active ? 'active' : 'inactive'} /> : '—' },
        { title: 'Action', render: row => row.doctor_id && row.is_active ? <button type="button" className="text-link" onClick={() => setChanging(row)}>{row.doctor_active ? 'Pause listing' : 'Activate listing'}</button> : '—' },
      ]} /><Pager page={page} onChange={setOffset} />
    </>}</Result></Panel>
    {changing && <FormDialog title={changing.doctor_active ? 'Pause doctor listing' : 'Activate doctor listing'} submitLabel="Save listing" onClose={() => setChanging(null)} onSubmit={async () => {
      await write(`/doctors/${changing.doctor_id}`, 'PATCH', { is_active: !changing.doctor_active })
      retry()
    }}><p>{changing.doctor_active ? 'Patients will not find this doctor in the clinic directory while the listing is paused.' : 'Patients can find this doctor in your clinic directory once the listing is active.'}</p></FormDialog>}
  </>
}

export function Settings({ account, workspace }: { account: Account; workspace: Workspace }) {
  const [password, setPassword] = useState(false)
  const [editingProfile, setEditingProfile] = useState(false)
  const profile = useEndpoint<StaffDetails>(workspace.role !== 'super_admin' && workspace.clinic ? '/staff-profile/me' : null)
  const details = profile.state.status === 'ready' ? profile.state.data : null
  return <>
    <PageHeading title="Account settings" description="Manage your sign-in and display preferences." />
    <div className="settings-grid">
      <Panel title="Profile" actions={details && <Button variant="secondary" onClick={() => setEditingProfile(true)}>Edit profile</Button>}>
        <dl className="detail-grid"><div><dt>Name</dt><dd>{details?.display_name || account.display_name || '—'}</dd></div><div><dt>Login email</dt><dd>{account.email || '—'}</dd></div><div><dt>Workspace role</dt><dd>{roleLabels[workspace.role]}</dd></div><div><dt>Clinic</dt><dd>{workspace.clinic?.name || '—'}</dd></div></dl>
        {workspace.role !== 'super_admin' && <Result state={profile.state} retry={profile.retry}>{() => null}</Result>}
      </Panel>
      <Panel title="Appearance" description="Choose how MediConnect AI looks on this device."><div className="settings-theme"><ThemeOptions /></div></Panel>
    </div>
    {editingProfile && details && <FormDialog title="Edit your staff profile" submitLabel="Save profile" onClose={() => setEditingProfile(false)} onSubmit={async form => {
      await write('/staff-profile/me', 'PUT', readStaffDetails(form))
      profile.retry()
    }}>
      <Field label="Full name"><input name="display_name" maxLength={150} defaultValue={details.display_name} required /></Field>
      <ContactField value={details.contact_phone} />
      <StaffDetailsFields details={details} />
    </FormDialog>}
    <Panel title="Password" description={account.email ? 'Change your password for future sign-ins.' : undefined} actions={account.email && <Button variant="secondary" onClick={() => setPassword(true)}><KeyRound size={17} />Change password</Button>}>
      {!account.email && <Empty title="No email sign-in available" />}
    </Panel>
    {password && <FormDialog title="Change password" submitLabel="Update password" successMessage="Password updated." onClose={() => setPassword(false)} onSubmit={async form => {
      const next = String(form.get('new_password'))
      if (next !== String(form.get('confirm_password'))) throw new ApiError('The new passwords do not match.')
      await write('/auth/password', 'PUT', { current_password: String(form.get('current_password')), new_password: next })
    }}>
      <Field label="Current password"><input type="password" name="current_password" autoComplete="current-password" maxLength={256} required /></Field>
      <Field label="New password" hint="Use at least eight characters."><input type="password" name="new_password" autoComplete="new-password" minLength={8} maxLength={256} required /></Field>
      <Field label="Confirm new password"><input type="password" name="confirm_password" autoComplete="new-password" minLength={8} maxLength={256} required /></Field>
    </FormDialog>}
  </>
}
