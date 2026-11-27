import { Copy, UserPlus } from 'lucide-react'
import { useCallback, useState } from 'react'
import { allPages, pathFor, write } from '../lib/api'
import type { Clinic, Page, Row, Specialization } from '../lib/types'
import { roleLabels } from '../lib/types'
import { useEndpoint, useResource } from '../lib/useResource'
import { Badge, Button, Dialog, Empty, Field, FormDialog, PageHeading, Panel, Pager, Result, Table } from '../components/ui'
import { ContactField, PasswordFields, StaffDetailsFields, readPasswordPair, readStaffDetails } from '../components/StaffFields'
import type { StaffDetails } from '../components/StaffFields'
import { DoctorRequests } from './DoctorRequests'

type ClinicRole = 'clinic_admin' | 'doctor' | 'staff'
interface Staff extends Row, StaffDetails {
  email: string | null
  display_name: string
  clinic_name: string
  role: ClinicRole
  is_active: boolean
  archived_at: string | null
  specialization_id: string | null
}
interface Credentials { email: string; role: ClinicRole; initial_password: string }

function CredentialsDialog({ credentials, onClose }: { credentials: Credentials; onClose: () => void }) {
  const [copied, setCopied] = useState('')
  const [copyFailed, setCopyFailed] = useState(false)
  async function copy(label: string, value: string) {
    try { await navigator.clipboard.writeText(value); setCopied(label); setCopyFailed(false) }
    catch { setCopyFailed(true) }
  }
  return <Dialog title={`${roleLabels[credentials.role]} account created`} onClose={onClose}>
    <div className="dialog-body">
      <p className="context-line mb-4">Share these details privately. The staff member can sign in to the web portal with them and change the password in Account settings. The initial password is displayed once.</p>
      {[["Login email", credentials.email], ["Initial password", credentials.initial_password]].map(([label, value]) =>
        <div key={label} className="mb-3"><Field label={label}><input readOnly value={value} className="mono" autoComplete="off" onFocus={event => event.currentTarget.select()} /></Field>
          <div className="mt-2"><Button variant="secondary" onClick={() => void copy(label, value)}><Copy size={16} />Copy {label.toLowerCase()}</Button></div>
        </div>)}
      <p role="status" className="context-line">{copyFailed ? 'Select the field to copy it manually.' : copied && `${copied} copied.`}</p>
      <div className="dialog-actions"><Button onClick={onClose}>Done</Button></div>
    </div>
  </Dialog>
}

function StaffForm({ member, clinics, specializations, onCreated, onEdited, onClose }: {
  member?: Staff; clinics: Clinic[]; specializations: Specialization[]; onCreated: (credentials: Credentials) => void
  onEdited: () => void; onClose: () => void
}) {
  const [role, setRole] = useState<ClinicRole>(member?.role || 'staff')
  return <FormDialog title={member ? 'Edit staff profile' : 'Add new staff'} submitLabel={member ? 'Save profile' : 'Create account'}
    successMessage={member ? 'Staff profile saved.' : 'Staff account created.'} onClose={onClose} onSubmit={async form => {
    const details = { ...readStaffDetails(form, !member), specialization_id: role === 'doctor' ? String(form.get('specialization_id') || '') || null : null }
    if (member) {
      await write(`/admin/staff/${member.id}`, 'PUT', details)
      onEdited()
      return
    }
    const { password, confirm_password } = readPasswordPair(form)
    const credentials = await write<Credentials>('/admin/staff', 'POST', {
      ...details, email: String(form.get('email')).trim(), role, clinic_id: String(form.get('clinic_id')),
      initial_password: password, confirm_password,
    })
    onCreated(credentials)
  }}>
    <Field label="Full name"><input name="display_name" maxLength={150} required defaultValue={member?.display_name || ''} /></Field>
    <Field label="Email address"><input name="email" type="email" maxLength={254} defaultValue={member?.email || ''} readOnly={!!member} required={!member} /></Field>
    <ContactField value={member?.contact_phone} required={!member} />
    {member ? <p className="context-line">{roleLabels[member.role]} · {member.clinic_name}</p> : <>
      <PasswordFields label="Initial password" />
      <Field label="Role"><select value={role} onChange={event => setRole(event.target.value as ClinicRole)}><option value="staff">Clinic Staff</option><option value="doctor">Doctor</option><option value="clinic_admin">Clinic Admin</option></select></Field>
      <Field label="Clinic"><select name="clinic_id" required defaultValue=""><option value="" disabled>Select a clinic</option>{clinics.map(clinic => <option key={clinic.id} value={clinic.id}>{clinic.name}</option>)}</select></Field>
    </>}
    {role === 'doctor' && <Field label="Specialization (optional)"><select name="specialization_id" defaultValue={member?.specialization_id || ''}><option value="">No specialization selected</option>{specializations.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></Field>}
    <StaffDetailsFields details={member} />
  </FormDialog>
}

export function StaffAccounts() {
  const [clinicId, setClinicId] = useState('')
  const [role, setRole] = useState('')
  const [status, setStatus] = useState('')
  const [query, setQuery] = useState('')
  const [search, setSearch] = useState('')
  const [offset, setOffset] = useState(0)
  const [creating, setCreating] = useState(false)
  const [editing, setEditing] = useState<Staff | null>(null)
  const [deleting, setDeleting] = useState<Staff | null>(null)
  const [changing, setChanging] = useState<Staff | null>(null)
  const [credentials, setCredentials] = useState<Credentials | null>(null)
  const loadOptions = useCallback(async (signal: AbortSignal) => {
    const [clinics, specializations] = await Promise.all([
      allPages<Clinic>('/clinics', {}, signal), allPages<Specialization>('/specializations', {}, signal),
    ])
    return { clinics, specializations }
  }, [])
  const options = useResource(loadOptions)
  const roster = useEndpoint<Page<Staff>>(pathFor('/admin/staff', { clinic_id: clinicId, role, status, q: search, limit: 15, offset }))
  const activeClinics = options.state.status === 'ready' ? options.state.data.clinics.filter(clinic => clinic.is_active) : []

  return <>
    <PageHeading title="Staff management" description="Manage clinic staff, doctors, and doctor registration requests."
      actions={<Button onClick={() => setCreating(true)} disabled={!activeClinics.length}><UserPlus size={18} />Add new staff</Button>} />
    <Result state={options.state} retry={options.retry}>{({ clinics, specializations }) => <>
      {!activeClinics.length && <Panel title="Clinic setup"><Empty title="Create an active clinic first" action={<a href="#clinics" className="button button-secondary">Open clinic settings</a>} /></Panel>}
      <Panel title="Clinic staff" actions={<div className="flex flex-wrap gap-2"><label className="inline-field"><span>Clinic</span><select value={clinicId} onChange={event => { setClinicId(event.target.value); setOffset(0) }}><option value="">All clinics</option>{clinics.map(clinic => <option key={clinic.id} value={clinic.id}>{clinic.name}</option>)}</select></label>
        <label className="inline-field"><span>Role</span><select value={role} onChange={event => { setRole(event.target.value); setOffset(0) }}><option value="">All roles</option><option value="staff">Clinic Staff</option><option value="doctor">Doctor</option><option value="clinic_admin">Clinic Admin</option></select></label>
        <label className="inline-field"><span>Status</span><select value={status} onChange={event => { setStatus(event.target.value); setOffset(0) }}><option value="">Current staff</option><option value="active">Active</option><option value="inactive">Inactive</option><option value="archived">Archived</option></select></label></div>}>
        <form className="flex flex-wrap items-end gap-2 mb-4" onSubmit={event => { event.preventDefault(); setSearch(query.trim()); setOffset(0) }}>
          <Field label="Search by name, email, or mobile"><input type="search" value={query} onChange={event => setQuery(event.target.value)} maxLength={120} /></Field>
          <Button type="submit" variant="secondary">Search</Button>
          {search && <Button variant="secondary" onClick={() => { setQuery(''); setSearch(''); setOffset(0) }}>Clear</Button>}
        </form>
        <Result state={roster.state} retry={roster.retry}>{page => <>
          <Table label="Clinic staff" rows={page.items} empty="No staff accounts match this view" columns={[
            { title: 'Staff member', render: row => <div className="record-name"><div><strong>{row.display_name}</strong>{row.email && <small>{row.email}</small>}{row.contact_phone && <small>{row.contact_phone}</small>}</div></div> },
            { title: 'Role', render: row => roleLabels[row.role] },
            { title: 'Clinic', render: row => row.clinic_name },
            { title: 'Account status', render: row => <Badge value={row.archived_at ? 'archived' : row.is_active ? 'active' : 'inactive'} /> },
            { title: 'Actions', render: row => row.archived_at ? '—' : <div className="flex flex-wrap gap-x-3">
              <button type="button" className="text-link" onClick={() => setEditing(row)}>Edit</button>
              <button type="button" className="text-link" onClick={() => setChanging(row)}>{row.is_active ? 'Deactivate' : 'Activate'}</button>
              <button type="button" className="text-link" onClick={() => setDeleting(row)}>Delete</button>
            </div> },
          ]} /><Pager page={page} onChange={setOffset} />
        </>}</Result>
      </Panel>
      <DoctorRequests clinics={activeClinics} specializations={specializations} refreshRoster={roster.retry} />
      {(creating || editing) && <StaffForm member={editing || undefined} clinics={activeClinics} specializations={specializations} onEdited={roster.retry}
        onClose={() => { setCreating(false); setEditing(null) }} onCreated={result => {
        setCredentials(result)
        setOffset(0)
        roster.retry()
      }} />}
    </>}</Result>
    {deleting && <FormDialog title="Delete staff membership" submitLabel="Delete staff" danger onClose={() => setDeleting(null)} onSubmit={async () => {
      await write(`/admin/staff/${deleting.id}`, 'DELETE')
      setOffset(0)
      roster.retry()
    }}><p>Remove {deleting.display_name} from {deleting.clinic_name}? Their clinic access will end, and the membership will move to Archived. Appointment and care history will be kept.</p></FormDialog>}
    {changing && <FormDialog title={changing.is_active ? 'Disable clinic access' : 'Enable clinic access'} submitLabel={changing.is_active ? 'Disable access' : 'Enable access'} danger={changing.is_active} onClose={() => setChanging(null)} onSubmit={async () => {
      await write(`/admin/staff/${changing.id}`, 'PATCH', { is_active: !changing.is_active })
      roster.retry()
    }}><p>{changing.display_name} {changing.is_active ? 'will lose access to' : 'will regain access to'} {changing.clinic_name} as {roleLabels[changing.role]}.</p></FormDialog>}
    {credentials && <CredentialsDialog credentials={credentials} onClose={() => setCredentials(null)} />}
  </>
}
