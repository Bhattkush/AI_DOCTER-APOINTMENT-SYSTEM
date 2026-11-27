import { ClipboardPlus, FileHeart, Plus, Search, UserRound } from 'lucide-react'
import { useCallback, useState } from 'react'
import { ApiError, allPages, pathFor, write } from '../lib/api'
import { dateLabel, initials, scopeFor, timeLabel } from '../lib/dates'
import type { Appointment, MedicalRecord, Page, Patient, Prescription, Workspace } from '../lib/types'
import { useEndpoint, useResource } from '../lib/useResource'
import { usePatientNames } from '../lib/workspaceData'
import { Badge, Button, Dialog, Empty, Field, FormDialog, PageHeading, Panel, Pager, Result, Table } from '../components/ui'

function PatientDetail({ patient, workspace, onClose }: { patient: Patient; workspace: Workspace; onClose: () => void }) {
  const [offset, setOffset] = useState(0)
  const { state, retry } = useEndpoint<Page<Appointment>>(pathFor('/appointments', {
    ...scopeFor(workspace), patient_id: patient.id, limit: 6, offset,
  }))
  return <Dialog title={patient.display_name} onClose={onClose}><div className="dialog-body">
    <div className="patient-header"><div className="avatar">{initials(patient.display_name)}</div><div><small>Patient ID</small><p className="mono">{patient.id}</p></div></div>
    <h3 className="section-label">Appointment history</h3>
    <Result state={state} retry={retry}>{page => <>
      {page.items.length ? <ul className="activity-list">{page.items.map(item => <li key={item.id}><div><strong>{dateLabel(item.starts_at, workspace.timezone, { year: 'numeric' })}</strong><small>{timeLabel(item.starts_at, workspace.timezone)}</small></div><Badge value={item.status} /></li>)}</ul> : <Empty title="No appointment history" />}
      <Pager page={page} onChange={setOffset} />
    </>}</Result>
    {workspace.role === 'doctor' && <PatientRecords id={patient.id} workspace={workspace} />}
  </div></Dialog>
}

function PatientRecords({ id, workspace }: { id: string; workspace: Workspace }) {
  const [offset, setOffset] = useState(0)
  const { state, retry } = useEndpoint<Page<MedicalRecord>>(pathFor('/medical-records', {
    ...scopeFor(workspace), patient_id: id, limit: 5, offset,
  }))
  return <section><h3 className="section-label">Medical history</h3><Result state={state} retry={retry}>{page => <>
    {page.items.length ? <ul className="activity-list">{page.items.map(record => <li key={record.id}><div><strong>{record.title}</strong><small>{dateLabel(record.created_at, workspace.timezone, { year: 'numeric' })}</small></div></li>)}</ul> : <Empty title="No medical records" />}
    <Pager page={page} onChange={setOffset} />
  </>}</Result></section>
}

function PatientLookup({ id, workspace, onClose }: { id: string; workspace: Workspace; onClose: () => void }) {
  const { state, retry } = useEndpoint<Page<Patient>>(pathFor('/patients', { ...scopeFor(workspace), patient_ids: [id], limit: 1 }))
  if (state.status === 'ready' && state.data.items[0]) return <PatientDetail patient={state.data.items[0]} workspace={workspace} onClose={onClose} />
  return <Dialog title="Patient details" onClose={onClose}><div className="dialog-body"><Result state={state} retry={retry}>{() => <Empty title="Patient unavailable" detail="This profile is outside the current workspace or no longer accessible." />}</Result></div></Dialog>
}

export function Patients({ workspace, selectedId }: { workspace: Workspace; selectedId?: string }) {
  const [query, setQuery] = useState('')
  const [offset, setOffset] = useState(0)
  const [active, setActive] = useState<Patient | null>(null)
  const { state, retry } = useEndpoint<Page<Patient>>(pathFor('/patients', { ...scopeFor(workspace), q: query, limit: 15, offset }))
  return <>
    <PageHeading title="Patients" description={workspace.role === 'doctor' ? 'Find patients with a confirmed or completed appointment assigned to you.' : 'Find patients with appointments at your clinic.'} />
    <Panel title="Patient directory" actions={<form className="search-form" onSubmit={event => {
      event.preventDefault()
      setOffset(0)
      setQuery(String(new FormData(event.currentTarget).get('q')).trim())
    }}><label className="input-icon"><span className="sr-only">Patient name</span><Search size={17} /><input name="q" type="search" placeholder="Search by name" maxLength={100} /></label><Button type="submit" variant="secondary">Search</Button></form>}>
      <Result state={state} retry={retry}>{page => <>
        <Table rows={page.items} label="Patient directory" empty={query ? 'No patients match this search' : 'No patients yet'} columns={[
          { title: 'Patient', render: row => <div className="record-name"><div className="avatar">{initials(row.display_name)}</div><strong>{row.display_name}</strong></div> },
          { title: 'Profile created', render: row => dateLabel(row.created_at, workspace.timezone, { year: 'numeric' }) },
          { title: 'Details', render: row => <button type="button" className="text-link" onClick={() => setActive(row)}><UserRound size={16} />View patient</button> },
        ]} />
        <Pager page={page} onChange={setOffset} />
      </>}</Result>
    </Panel>
    {active && <PatientDetail patient={active} workspace={workspace} onClose={() => setActive(null)} />}
    {!active && selectedId && <PatientLookup id={selectedId} workspace={workspace} onClose={() => { window.location.hash = 'patients' }} />}
  </>
}

function NewEncounterDocument({ workspace, onClose, onSaved, kind }: { workspace: Workspace; onClose: () => void; onSaved: () => void; kind: 'prescription' | 'record' }) {
  const { clinic_id, doctor_id } = scopeFor(workspace)
  const load = useCallback(async (signal: AbortSignal) => {
    const options = await Promise.all(['confirmed', 'completed'].map(status => allPages<Appointment>('/appointments', { clinic_id, doctor_id, status }, signal)))
    return options.flat().sort((a, b) => Date.parse(b.starts_at) - Date.parse(a.starts_at))
  }, [clinic_id, doctor_id])
  const appointments = useResource(load)
  const rows = appointments.state.status === 'ready' ? appointments.state.data : []
  const names = usePatientNames(rows.map(row => row.patient_id), workspace)
  const lookup = names.state.status === 'ready' ? names.state.data : null
  const record = kind === 'record'
  return <FormDialog title={record ? 'New medical record' : 'New prescription'} submitLabel={record ? 'Save record' : 'Save prescription'} onClose={onClose} onSubmit={async form => {
    const appointment = String(form.get('appointment_id') || '')
    if (!rows.some(row => row.id === appointment)) throw new ApiError('Choose an eligible appointment first.')
    const notes = String(form.get('notes')).trim()
    if (!notes) throw new ApiError('Enter a note before saving.')
    if (record) await write('/medical-records', 'POST', { appointment_id: appointment, title: String(form.get('title')).trim(), notes })
    else await write('/prescriptions', 'POST', { appointment_id: appointment, instructions: notes })
    onSaved()
  }}>
    <Result state={appointments.state} retry={appointments.retry}>{data => data.length ? <Field label="Appointment"><select name="appointment_id" required defaultValue=""><option value="" disabled>Select an appointment</option>{data.map(row => <option key={row.id} value={row.id}>{lookup?.get(row.patient_id) || 'Patient appointment'} · {dateLabel(row.starts_at, workspace.timezone, { year: 'numeric' })} {timeLabel(row.starts_at, workspace.timezone)}</option>)}</select></Field> : <Empty title="No eligible appointments" detail="A confirmed or completed appointment assigned to you is required." />}</Result>
    {record && <Field label="Record title"><input name="title" required maxLength={150} /></Field>}
    <Field label={record ? 'Clinical notes' : 'Prescription instructions'}><textarea name="notes" required maxLength={20000} rows={6} /></Field>
  </FormDialog>
}

export function Prescriptions({ workspace }: { workspace: Workspace }) {
  const [offset, setOffset] = useState(0)
  const [create, setCreate] = useState(false)
  const [selected, setSelected] = useState<Prescription | null>(null)
  const { state, retry } = useEndpoint<Page<Prescription>>(pathFor('/prescriptions', { ...scopeFor(workspace), limit: 15, offset }))
  const records = state.status === 'ready' ? state.data.items : []
  const names = usePatientNames(records.map(row => row.patient_id), workspace)
  const lookup = names.state.status === 'ready' ? names.state.data : null
  return <>
    <PageHeading title="Prescriptions" description="Issue and review prescriptions for your assigned encounters." actions={<Button onClick={() => setCreate(true)}><Plus size={18} />New prescription</Button>} />
    <Panel title="Prescription history"><Result state={state} retry={retry}>{page => <>
      <Table label="Prescription history" rows={page.items} empty="No prescriptions yet" columns={[
        { title: 'Patient', render: row => <div className="record-name"><div className="activity-icon"><ClipboardPlus size={18} /></div><strong>{lookup?.get(row.patient_id) || 'Patient appointment'}</strong></div> },
        { title: 'Issued', render: row => dateLabel(row.created_at, workspace.timezone, { year: 'numeric' }) },
        { title: 'Details', render: row => <button className="text-link" type="button" onClick={() => setSelected(row)}>View prescription</button> },
      ]} /><Pager page={page} onChange={setOffset} />
    </>}</Result></Panel>
    {create && <NewEncounterDocument kind="prescription" workspace={workspace} onClose={() => setCreate(false)} onSaved={() => { setOffset(0); retry() }} />}
    {selected && <Dialog title="Prescription" onClose={() => setSelected(null)}><div className="dialog-body"><p className="context-line">{lookup?.get(selected.patient_id) || 'Patient appointment'} · {dateLabel(selected.created_at, workspace.timezone, { year: 'numeric' })}</p><div className="prescription-notes">{selected.instructions}</div></div></Dialog>}
  </>
}

export function MedicalRecords({ workspace }: { workspace: Workspace }) {
  const [offset, setOffset] = useState(0)
  const [create, setCreate] = useState(false)
  const [active, setActive] = useState<MedicalRecord | null>(null)
  const { state, retry } = useEndpoint<Page<MedicalRecord>>(pathFor('/medical-records', { ...scopeFor(workspace), limit: 15, offset }))
  const names = usePatientNames(state.status === 'ready' ? state.data.items.map(row => row.patient_id) : [], workspace)
  const lookup = names.state.status === 'ready' ? names.state.data : null
  return <>
    <PageHeading title="Medical records" description="Document and review clinical notes for your assigned encounters." actions={<Button onClick={() => setCreate(true)}><Plus size={18} />New record</Button>} />
    <Panel title="Clinical records"><Result state={state} retry={retry}>{page => <>
      <Table rows={page.items} label="Medical records" empty="No medical records yet" columns={[
        { title: 'Record', render: row => <div className="record-name"><div className="activity-icon"><FileHeart size={18} /></div><strong>{row.title}</strong></div> },
        { title: 'Patient', render: row => lookup?.get(row.patient_id) || 'Patient encounter' },
        { title: 'Recorded', render: row => dateLabel(row.created_at, workspace.timezone, { year: 'numeric' }) },
        { title: 'Details', render: row => <button className="text-link" type="button" onClick={() => setActive(row)}>View record</button> },
      ]} /><Pager page={page} onChange={setOffset} />
    </>}</Result></Panel>
    {create && <NewEncounterDocument kind="record" workspace={workspace} onClose={() => setCreate(false)} onSaved={() => { setOffset(0); retry() }} />}
    {active && <Dialog title={active.title} onClose={() => setActive(null)}><div className="dialog-body"><p className="context-line">{lookup?.get(active.patient_id) || 'Patient encounter'} · {dateLabel(active.created_at, workspace.timezone, { year: 'numeric' })}</p><div className="prescription-notes">{active.notes || 'No text notes are attached to this record.'}</div></div></Dialog>}
  </>
}
