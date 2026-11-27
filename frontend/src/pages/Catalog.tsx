import { Building2, Pencil, Plus, Stethoscope } from 'lucide-react'
import { useCallback, useState } from 'react'
import { ApiError, allPages, pathFor, write } from '../lib/api'
import type { Clinic, Doctor, Page, Specialization, Workspace } from '../lib/types'
import { useEndpoint, useResource } from '../lib/useResource'
import { Badge, Button, Empty, Field, FormDialog, IconButton, PageHeading, Panel, Pager, Result, Table } from '../components/ui'

export function Clinics({ workspace, onChanged }: { workspace: Workspace; onChanged: () => void }) {
  const managed = workspace.clinic
  const platform = workspace.role === 'super_admin'
  const [offset, setOffset] = useState(0)
  const [editing, setEditing] = useState<Clinic | 'new' | null>(null)
  const clinics = useEndpoint<Page<Clinic>>(platform ? pathFor('/clinics', { limit: 15, offset }) : null)
  const target = editing === 'new' ? null : editing
  const columns = [
    { title: 'Clinic', render: (row: Clinic) => <div className="record-name"><div className="activity-icon"><Building2 size={18} /></div><div><strong>{row.name}</strong><small>{row.slug}</small></div></div> },
    { title: 'Time zone', render: (row: Clinic) => row.timezone },
    { title: 'Status', render: (row: Clinic) => <Badge value={row.is_active ? 'active' : 'inactive'} /> },
    { title: 'Edit', render: (row: Clinic) => <IconButton label={`Edit ${row.name}`} onClick={() => setEditing(row)}><Pencil size={17} /></IconButton> },
  ]
  return <>
    <PageHeading title="Clinic settings" description={platform ? 'Manage clinic profiles and availability across the platform.' : 'Manage the profile and availability for your clinic.'}
      actions={platform ? <Button onClick={() => setEditing('new')}><Plus size={18} />Add clinic</Button> : managed && <Button onClick={() => setEditing(managed)}><Pencil size={17} />Edit clinic</Button>} />
    {platform ? <Panel title="Clinic directory"><Result state={clinics.state} retry={clinics.retry}>{page => <><Table rows={page.items} columns={columns} label="Clinics" empty="No clinics yet" /><Pager page={page} onChange={setOffset} /></>}</Result></Panel>
      : managed && <Panel title={managed.name} description="Clinic profile" actions={<Badge value={managed.is_active ? 'active' : 'inactive'} />}>
        <dl className="detail-grid"><div><dt>Clinic name</dt><dd>{managed.name}</dd></div><div><dt>Clinic slug</dt><dd>{managed.slug}</dd></div><div><dt>Time zone</dt><dd>{managed.timezone}</dd></div><div><dt>Clinic ID</dt><dd className="mono">{managed.id}</dd></div></dl>
      </Panel>}
    {editing && <FormDialog title={target ? 'Edit clinic' : 'Add a clinic'} submitLabel={target ? 'Save clinic' : 'Create clinic'} onClose={() => setEditing(null)} onSubmit={async form => {
      const timezone = String(form.get('timezone')).trim()
      try { new Intl.DateTimeFormat('en-IN', { timeZone: timezone }) } catch { throw new ApiError('Enter a valid IANA time zone, such as Asia/Kolkata.') }
      const data = { name: String(form.get('name')).trim(), slug: String(form.get('slug')).trim(), timezone }
      if (target) await write(`/clinics/${target.id}`, 'PATCH', { ...data, is_active: form.get('is_active') === 'on' })
      else await write('/clinics', 'POST', data)
      clinics.retry()
      onChanged()
    }}>
      <Field label="Clinic name"><input name="name" defaultValue={target?.name} required maxLength={150} /></Field>
      <Field label="Clinic slug" hint="Use lowercase letters, numbers and hyphens."><input name="slug" defaultValue={target?.slug} required maxLength={100} pattern="[a-z0-9]+(-[a-z0-9]+)*" /></Field>
      <Field label="Time zone" hint="Use an IANA name such as Asia/Kolkata."><input name="timezone" defaultValue={target?.timezone || 'Asia/Kolkata'} required maxLength={64} /></Field>
      {target && <label className="checkbox-field"><input name="is_active" type="checkbox" defaultChecked={target.is_active} />Active clinic</label>}
    </FormDialog>}
  </>
}

export function Specializations() {
  const [offset, setOffset] = useState(0)
  const [editing, setEditing] = useState<Specialization | 'new' | null>(null)
  const { state, retry } = useEndpoint<Page<Specialization>>(pathFor('/specializations', { limit: 15, offset }))
  const target = editing === 'new' ? null : editing
  return <>
    <PageHeading title="Specializations" description="Maintain the categories clinics use to organize their doctors." actions={<Button onClick={() => setEditing('new')}><Plus size={18} />Add specialization</Button>} />
    <Panel title="Specialization directory"><Result state={state} retry={retry}>{page => <>
      <Table label="Specializations" rows={page.items} empty="No specializations yet" columns={[
        { title: 'Name', render: row => <strong>{row.name}</strong> },
        { title: 'Edit', render: row => <IconButton label={`Edit ${row.name}`} onClick={() => setEditing(row)}><Pencil size={17} /></IconButton> },
      ]} /><Pager page={page} onChange={setOffset} />
    </>}</Result></Panel>
    {editing && <FormDialog title={target ? 'Edit specialization' : 'New specialization'} submitLabel="Save specialization" onClose={() => setEditing(null)} onSubmit={async form => {
      await write(target ? `/specializations/${target.id}` : '/specializations', target ? 'PATCH' : 'POST', { name: String(form.get('name')).trim() })
      retry()
    }}><Field label="Specialization name"><input name="name" defaultValue={target?.name} required maxLength={150} /></Field></FormDialog>}
  </>
}

export function Doctors({ workspace }: { workspace: Workspace }) {
  const [offset, setOffset] = useState(0)
  const [editing, setEditing] = useState<Doctor | 'new' | null>(null)
  const [status, setStatus] = useState('all')
  const { state, retry } = useEndpoint<Page<Doctor>>(pathFor('/doctors', {
    clinic_id: workspace.clinic?.id, limit: 15, offset, is_active: status === 'all' ? undefined : status === 'active',
  }))
  const load = useCallback((signal: AbortSignal) => allPages<Specialization>('/specializations', {}, signal), [])
  const specializations = useResource(load)
  const target = editing === 'new' ? null : editing
  const labels = specializations.state.status === 'ready' ? specializations.state.data : []
  return <>
    <PageHeading title="Doctors" description={`Manage the doctor roster for ${workspace.clinic?.name}.`} actions={<Button onClick={() => setEditing('new')}><Plus size={18} />Add doctor</Button>} />
    <Panel title="Doctor roster" actions={<label className="inline-field"><span>Status</span><select value={status} onChange={event => { setStatus(event.target.value); setOffset(0) }}><option value="all">All statuses</option><option value="active">Active</option><option value="inactive">Inactive</option></select></label>}>
      <Result state={state} retry={retry}>{page => <>
        <Table label="Doctor roster" rows={page.items} empty="No doctors match this view" columns={[
          { title: 'Doctor', render: row => <div className="record-name"><div className="activity-icon"><Stethoscope size={18} /></div><strong>{row.display_name}</strong></div> },
          { title: 'Specialization', render: row => labels.find(item => item.id === row.specialization_id)?.name || '—' },
          { title: 'Status', render: row => <Badge value={row.is_active ? 'active' : 'inactive'} /> },
          { title: 'Edit', render: row => <IconButton label={`Edit ${row.display_name}`} onClick={() => setEditing(row)}><Pencil size={17} /></IconButton> },
        ]} /><Pager page={page} onChange={setOffset} />
      </>}</Result>
    </Panel>
    {editing && <FormDialog title={target ? 'Edit doctor' : 'Add a doctor'} submitLabel={target ? 'Save doctor' : 'Add doctor'} onClose={() => setEditing(null)} onSubmit={async form => {
      const specialization = form.get('specialization_id')
      if (!specialization) throw new ApiError('A specialization must be available before saving a doctor.')
      const data = { display_name: String(form.get('display_name')).trim(), specialization_id: specialization }
      if (target) await write(`/doctors/${target.id}`, 'PATCH', { ...data, is_active: form.get('is_active') === 'on' })
      else await write('/doctors', 'POST', { ...data, clinic_id: workspace.clinic?.id, user_id: String(form.get('user_id')).trim() })
      retry()
    }}>
      <Field label="Display name"><input required name="display_name" defaultValue={target?.display_name} maxLength={150} /></Field>
      {!target && <Field label="Staff user ID" hint="Enter the Supabase user UUID for an existing active doctor membership in this clinic."><input required name="user_id" spellCheck={false} pattern="[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}" /></Field>}
      <Result state={specializations.state} retry={specializations.retry}>{data => data.length ? <Field label="Specialization"><select required name="specialization_id" defaultValue={target?.specialization_id || ''}><option value="" disabled>Choose a specialization</option>{data.map(row => <option value={row.id} key={row.id}>{row.name}</option>)}</select></Field> : <Empty title="No specializations available" detail="Ask a Super Admin to create a specialization before adding a doctor." />}</Result>
      {target && <label className="checkbox-field"><input name="is_active" type="checkbox" defaultChecked={target.is_active} />Active doctor</label>}
    </FormDialog>}
  </>
}
