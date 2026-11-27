import { ChevronLeft, ChevronRight, Clock3, Plus } from 'lucide-react'
import { useState } from 'react'
import { ApiError, messageOf, pathFor, write } from '../lib/api'
import { dateLabel, dayKey, monthLabel, monthShift, scopeFor, timeLabel } from '../lib/dates'
import type { Appointment, Doctor, Page, Schedule, Workspace } from '../lib/types'
import { useEndpoint } from '../lib/useResource'
import { useMonthAppointments, usePatientNames, useWorkspaceDoctors } from '../lib/workspaceData'
import { Badge, Button, Empty, ErrorState, Field, FormDialog, IconButton, PageHeading, Panel, Pager, Result, Table } from '../components/ui'

const weekdays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

function calendarDays(month: string) {
  const [year, number] = month.split('-').map(Number)
  const first = new Date(Date.UTC(year, number - 1, 1)).getUTCDay()
  const leading = (first + 6) % 7
  const count = new Date(Date.UTC(year, number, 0)).getUTCDate()
  return Array.from({ length: Math.ceil((leading + count) / 7) * 7 }, (_, index) => new Date(Date.UTC(year, number - 1, index + 1 - leading)).toISOString().slice(0, 10))
}

function Availability({ workspace, doctors, create, onCreate }: {
  workspace: Workspace; doctors: Doctor[]; create: boolean; onCreate: (value: boolean) => void
}) {
  const [offset, setOffset] = useState(0)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState('')
  const { state, retry } = useEndpoint<Page<Schedule>>(pathFor('/doctor-schedules', { ...scopeFor(workspace), limit: 10, offset }))
  const next = (record: Schedule) => {
    setError('')
    setBusy(record.id)
    void write(`/doctor-schedules/${record.id}`, 'PATCH', { is_open: !record.is_open }).then(retry)
      .catch(failure => setError(messageOf(failure))).finally(() => setBusy(null))
  }

  return <Panel title="Doctor availability" description="Manage windows that patients can book." actions={doctors.some(doctor => doctor.is_active) && <Button variant="secondary" onClick={() => onCreate(true)}><Plus size={17} />Add window</Button>}>
    {error && <ErrorState message={error} />}
    <Result state={state} retry={retry}>{page => <>
      <Table rows={page.items} label="Doctor availability" empty="No availability windows" columns={[
        { title: 'Doctor', render: row => doctors.find(doctor => doctor.id === row.doctor_id)?.display_name || 'Assigned doctor' },
        { title: 'Date', render: row => dateLabel(row.starts_at, workspace.timezone, { year: 'numeric' }) },
        { title: 'Window', render: row => `${timeLabel(row.starts_at, workspace.timezone)} – ${timeLabel(row.ends_at, workspace.timezone)}` },
        { title: 'Status', render: row => <Badge value={row.is_open ? 'open' : 'closed'} /> },
        { title: 'Action', render: row => <button className="text-link" type="button" disabled={busy !== null} onClick={() => next(row)}>{busy === row.id ? 'Saving…' : row.is_open ? 'Close window' : 'Reopen window'}</button> },
      ]} />
      <Pager page={page} onChange={setOffset} />
    </>}</Result>
    {create && <FormDialog title="New availability window" submitLabel="Save availability" onClose={() => onCreate(false)} onSubmit={async form => {
      const start = new Date(String(form.get('starts_at')))
      const end = new Date(String(form.get('ends_at')))
      if (!Number.isFinite(+start) || !Number.isFinite(+end) || end <= start) throw new ApiError('The end time must follow the start time.')
      await write('/doctor-schedules', 'POST', {
        clinic_id: workspace.clinic!.id, doctor_id: workspace.doctorId || String(form.get('doctor_id')),
        starts_at: start.toISOString(), ends_at: end.toISOString(),
      })
      setOffset(0)
      retry()
    }}>
      {workspace.role !== 'doctor' && <Field label="Doctor"><select name="doctor_id" required defaultValue=""><option value="" disabled>Select a doctor</option>{doctors.filter(doctor => doctor.is_active).map(doctor => <option key={doctor.id} value={doctor.id}>{doctor.display_name}</option>)}</select></Field>}
      <Field label="Starts" hint={`Times are entered in your device time zone (${Intl.DateTimeFormat().resolvedOptions().timeZone}).`}><input required name="starts_at" type="datetime-local" /></Field>
      <Field label="Ends"><input required name="ends_at" type="datetime-local" /></Field>
    </FormDialog>}
  </Panel>
}

export function Calendar({ workspace }: { workspace: Workspace }) {
  const current = dayKey(new Date(), workspace.timezone)
  const [selected, setSelected] = useState(current)
  const [month, setMonth] = useState(current.slice(0, 7))
  const [cancel, setCancel] = useState<Appointment | null>(null)
  const [create, setCreate] = useState(false)
  const appointments = useMonthAppointments(month, workspace)
  const doctorData = useWorkspaceDoctors(workspace)
  const doctors = doctorData.state.status === 'ready' ? doctorData.state.data : []
  const rows = appointments.state.status === 'ready' ? appointments.state.data : []
  const dayRows = rows.filter(row => dayKey(row.starts_at, workspace.timezone) === selected)
  const names = usePatientNames(dayRows.map(row => row.patient_id), workspace)
  const nameLookup = names.state.status === 'ready' ? names.state.data : null

  function changeMonth(amount: number) {
    const next = monthShift(month, amount)
    setMonth(next)
    setSelected(`${next}-01`)
  }

  return <>
    <PageHeading title="Appointment calendar" description={`${workspace.role === 'staff' ? 'Review clinic bookings' : 'Review bookings and manage availability'} · ${workspace.timezone}`}
      actions={workspace.role !== 'staff' && doctors.some(doctor => doctor.is_active) && <Button onClick={() => setCreate(true)}><Plus size={18} />New availability</Button>} />
    <div className="calendar-layout">
      <Panel title={monthLabel(month)} actions={<div className="calendar-control"><IconButton label="Previous month" onClick={() => changeMonth(-1)}><ChevronLeft size={18} /></IconButton><Button variant="secondary" onClick={() => { setSelected(current); setMonth(current.slice(0, 7)) }}>Today</Button><IconButton label="Next month" onClick={() => changeMonth(1)}><ChevronRight size={18} /></IconButton></div>}>
        <Result state={appointments.state} retry={appointments.retry}>{data => {
          const counts = new Map<string, number>()
          data.forEach(row => { const key = dayKey(row.starts_at, workspace.timezone); counts.set(key, (counts.get(key) || 0) + 1) })
          return <div className="calendar-grid">
            {weekdays.map(day => <div className="calendar-weekday" key={day}>{day}</div>)}
            {calendarDays(month).map(key => {
              const isOutside = !key.startsWith(month)
              const count = counts.get(key) || 0
              return <button key={key} type="button" disabled={isOutside} aria-pressed={key === selected} aria-current={key === current ? 'date' : undefined} aria-label={`${key}${count ? `, ${count} appointments` : ''}`} className="calendar-day" onClick={() => setSelected(key)}>
                <span>{Number(key.slice(-2))}</span>{count > 0 && <small><i />{count}<span className="calendar-count-label"> {count === 1 ? 'booking' : 'bookings'}</span></small>}
              </button>
            })}
          </div>
        }}</Result>
      </Panel>
      <Panel title={dateLabel(`${selected}T12:00:00Z`, 'UTC', { weekday: 'long', month: 'long' })} description="Daily appointments">
        <Result state={appointments.state} retry={appointments.retry}>{() => dayRows.length ? <ul className="daily-list">{dayRows.map(row => <li key={row.id}>
          <div><Clock3 size={17} aria-hidden="true" />{timeLabel(row.starts_at, workspace.timezone)} – {timeLabel(row.ends_at, workspace.timezone)}<Badge value={row.status} /></div>
          <strong>{nameLookup?.get(row.patient_id) || 'Patient appointment'}</strong><small>{doctors.find(doctor => doctor.id === row.doctor_id)?.display_name}</small>
          {row.status === 'confirmed' && Date.parse(row.starts_at) > Date.now() && <button type="button" className="text-link danger-link" onClick={() => setCancel(row)}>Cancel appointment</button>}
        </li>)}</ul> : <Empty title="No appointments" detail="There are no bookings for the selected day." />}</Result>
      </Panel>
    </div>
    {workspace.role !== 'staff' && <Result state={doctorData.state} retry={doctorData.retry}>{data => <Availability workspace={workspace} doctors={data} create={create} onCreate={setCreate} />}</Result>}
    {cancel && <FormDialog title="Cancel appointment" submitLabel="Cancel appointment" danger onClose={() => setCancel(null)} onSubmit={async () => { await write(`/appointments/${cancel.id}/cancel`, 'POST'); appointments.retry() }}>
      <p>The booking on <strong>{dateLabel(cancel.starts_at, workspace.timezone)} at {timeLabel(cancel.starts_at, workspace.timezone)}</strong> will be cancelled and the time slot released.</p>
    </FormDialog>}
  </>
}
