import { Activity, Building2, CalendarCheck, CalendarDays, CircleDollarSign, ClipboardPlus, Clock3, Layers3, Stethoscope, UsersRound } from 'lucide-react'
import { useCallback, useState } from 'react'
import { allPages, api, pathFor } from '../lib/api'
import { dateLabel, dayKey, monthLabel, monthRange, scopeFor, timeLabel } from '../lib/dates'
import type { Appointment, BookingTotals, Clinic, ClinicStaff, Page, Payment, Subscription, Workspace } from '../lib/types'
import { useEndpoint, useResource } from '../lib/useResource'
import { useMonthAppointments, usePatientNames } from '../lib/workspaceData'
import { Badge, Button, Empty, Metric, PageHeading, Panel, Result, Table } from '../components/ui'

const rupees = (paise: number) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 }).format(paise / 100)

function MonthField({ month, onChange }: { month: string; onChange: (month: string) => void }) {
  return <label className="inline-field"><span>Reporting month</span><input className="month-input" type="month" value={month} min="2000-01" max="2099-12" onChange={event => {
    if (/^20\d{2}-(0[1-9]|1[0-2])$/.test(event.target.value)) onChange(event.target.value)
  }} /></label>
}

function PlatformOverview({ report, workspace }: { report: boolean; workspace: Workspace }) {
  const [month, setMonth] = useState(() => dayKey(new Date(), workspace.timezone).slice(0, 7))
  const load = useCallback(async (signal: AbortSignal) => {
    const [clinics, plans, staff] = await Promise.all([
      allPages<Clinic>('/clinics', {}, signal), allPages<Subscription>('/subscriptions', {}, signal),
      api<Page<{ id: string; display_name: string; clinic_name: string; created_at: string }>>('/admin/staff?limit=5', { signal }),
    ])
    return { clinics, plans, staff: staff.items }
  }, [])
  const summary = useResource(load)
  const revenue = useEndpoint<BookingTotals>(pathFor('/reports/platform-bookings', { month: `${month}-01` }))

  return <>
    <PageHeading title={report ? 'Platform reports' : 'Platform overview'} description={report ? 'Track verified booking collections and the status of clinic subscriptions.' : 'Monitor clinic operations and manage platform access.'}
      actions={<div className="dashboard-toolbar"><MonthField month={month} onChange={setMonth} />{!report && <a className="button button-primary" href="#clinics"><Building2 size={17} />Manage clinics</a>}</div>} />
    <Result state={summary.state} retry={summary.retry}>{({ clinics, plans, staff }) => {
      const active = clinics.filter(clinic => clinic.is_active).length
      const planGroups = ['active', 'trialing', 'past_due', 'cancelled', 'expired'].map(status => ({ status, count: plans.filter(plan => plan.status === status).length }))
      const activity = [
        ...staff.map(row => ({ id: `staff-${row.id}`, label: 'Staff access added', description: `${row.display_name} · ${row.clinic_name}`, time: row.created_at })),
        ...clinics.map(row => ({ id: `clinic-${row.id}`, label: 'Clinic profile updated', description: row.name, time: row.updated_at })),
        ...plans.map(row => ({ id: `plan-${row.id}`, label: 'Subscription updated', description: row.plan_code, time: row.updated_at })),
      ].sort((a, b) => Date.parse(b.time) - Date.parse(a.time)).slice(0, 6)
      return <>
        <div className="metrics-grid metrics-dense"><Metric label="Total clinics" value={clinics.length} icon={<Building2 size={20} />} /><Metric label="Active clinics" value={active} color="teal" icon={<Activity size={20} />} /><Metric label="Active subscriptions" value={planGroups[0].count} color="violet" icon={<Layers3 size={20} />} /><Metric label="Verified booking revenue" value={revenue.state.status === 'ready' ? rupees(revenue.state.data.verified_paise) : '—'} note={monthLabel(month)} color="teal" icon={<CircleDollarSign size={20} />} /></div>
        <div className="split-grid">
          <Panel title="Booking collections" description={`${monthLabel(month)} · Asia/Kolkata`}>
            <Result state={revenue.state} retry={revenue.retry}>{totals => <dl className="detail-grid"><div><dt>Verified booking fees</dt><dd>{rupees(totals.verified_paise)}</dd></div><div><dt>Verified transactions</dt><dd>{totals.verified_count}</dd></div></dl>}</Result>
            <p className="panel-paragraph context-line">Subscription revenue requires a billing ledger.</p>
          </Panel>
          <Panel title="Subscriptions by status" actions={<a className="text-link" href="#subscriptions">View subscriptions</a>}>
            {plans.length ? <div className="status-breakdown">{planGroups.map(row => <div key={row.status}><Badge value={row.status} /><progress max={plans.length} value={row.count} aria-label={`${row.status} subscriptions`} /><strong>{row.count}</strong></div>)}</div> : <Empty title="No subscription records" detail="Manual and Razorpay-linked plans will appear here." />}
          </Panel>
        </div>
        <div className="split-grid">
          <Panel title="Recent platform activity" description="Latest changes to clinic profiles, staff assignments and plans">
            {activity.length ? <ul className="activity-list">{activity.map(item => <li key={item.id}><span className="activity-icon"><Activity size={17} aria-hidden="true" /></span><div><strong>{item.label}</strong><small>{item.description}</small></div><time className="context-line" dateTime={item.time}>{dateLabel(item.time, workspace.timezone)}</time></li>)}</ul> : <Empty title="No activity yet" />}
          </Panel>
          {!report && <Panel title="Quick actions"><div className="dashboard-links"><a className="button button-secondary" href="#staff"><UsersRound size={17} />Manage staff</a><a className="button button-secondary" href="#subscriptions"><Layers3 size={17} />Review subscriptions</a><a className="button button-secondary" href="#reports"><Activity size={17} />View reports</a></div></Panel>}
        </div>
      </>
    }}</Result>
  </>
}

function weekIndex(row: Appointment, timezone: string) { return Math.floor((Number(dayKey(row.starts_at, timezone).slice(-2)) - 1) / 7) }

function AppointmentChart({ rows, month, timezone, selected, select }: {
  rows: Appointment[]; month: string; timezone: string; selected: number | null; select: (index: number) => void
}) {
  const [year, number] = month.split('-').map(Number)
  const days = new Date(Date.UTC(year, number, 0)).getUTCDate()
  const weeks = Array.from({ length: Math.ceil(days / 7) }, (_, i) => ({ label: `${i * 7 + 1}–${Math.min(days, (i + 1) * 7)}`, booked: 0, completed: 0 }))
  for (const row of rows) {
    const week = weeks[weekIndex(row, timezone)]
    if (week) { week.booked++; if (row.status === 'completed') week.completed++ }
  }
  const max = Math.max(1, ...weeks.map(row => row.booked))
  const focus = selected === null ? null : weeks[selected]
  return <div className="chart-section">
    <div className="chart-key"><span><i />Appointments</span><span><i className="completed" />Completed</span></div>
    <div className="chart-interactive" style={{ gridTemplateColumns: `repeat(${weeks.length},minmax(0,1fr))` }} aria-label="Weekly appointment activity">
      {weeks.map((row, i) => <button key={row.label} type="button" aria-pressed={selected === i} aria-label={`Days ${row.label}: ${row.booked} appointments, ${row.completed} completed`} onClick={() => select(i)}>
        <span className="bar-slot" aria-hidden="true"><i style={{ height: `${row.booked * 100 / max}%` }} /><i style={{ height: `${row.completed * 100 / max}%` }} /></span><small>{row.label}</small>
      </button>)}
    </div>
    <p className="chart-caption" role="status">{focus ? `Days ${focus.label}: ${focus.booked} appointments, ${focus.completed} completed.` : 'Select a week to filter the appointment table.'}</p>
  </div>
}

function AppointmentsNow({ workspace, todayRows }: { workspace: Workspace; todayRows: Appointment[] | null }) {
  const [mode, setMode] = useState<'today' | 'upcoming'>('today')
  const [from] = useState(() => new Date().toISOString())
  const upcoming = useEndpoint<Page<Appointment>>(mode === 'upcoming' ? pathFor('/appointments', { ...scopeFor(workspace), starts_from: from, status: 'confirmed', sort: 'earliest', limit: 5 }) : null)
  const state = mode === 'today' ? (todayRows === null ? { status: 'loading' as const } : { status: 'ready' as const, data: todayRows }) : upcoming.state.status === 'ready' ? { status: 'ready' as const, data: upcoming.state.data.items } : upcoming.state
  const names = usePatientNames(state.status === 'ready' ? state.data.slice(0, 5).map(row => row.patient_id) : [], workspace)
  const lookup = names.state.status === 'ready' ? names.state.data : null
  return <Panel title="Schedule" actions={<div className="segmented"><button type="button" aria-pressed={mode === 'today'} onClick={() => setMode('today')}>Today</button><button type="button" aria-pressed={mode === 'upcoming'} onClick={() => setMode('upcoming')}>Upcoming</button></div>}>
    <Result state={state} retry={upcoming.retry}>{rows => rows.length ? <ul className="activity-list">{rows.slice(0, 5).map(row => <li key={row.id}><span className="activity-icon"><Clock3 size={17} /></span><div><strong>{lookup?.get(row.patient_id) || 'Patient appointment'}</strong><small>{dateLabel(row.starts_at, workspace.timezone)} · {timeLabel(row.starts_at, workspace.timezone)}</small></div><Badge value={row.status} /></li>)}</ul> : <Empty title={mode === 'today' ? 'No appointments today' : 'No upcoming appointments'} action={<a href="#calendar" className="text-link">Open calendar</a>} />}</Result>
  </Panel>
}

function AppointmentTable({ rows, workspace, week, onClear }: { rows: Appointment[]; workspace: Workspace; week: number | null; onClear: () => void }) {
  const recent = rows.filter(row => week === null || weekIndex(row, workspace.timezone) === week).sort((a, b) => Date.parse(b.starts_at) - Date.parse(a.starts_at)).slice(0, 8)
  const names = usePatientNames(recent.map(row => row.patient_id), workspace)
  const lookup = names.state.status === 'ready' ? names.state.data : null
  return <Panel title="Recent appointments" actions={week !== null ? <Button variant="secondary" onClick={onClear}>Clear week filter</Button> : <a className="text-link" href="#calendar">Open calendar</a>}>
    <Table label="Recent appointments" rows={recent} empty="No appointments in this period" columns={[
      { title: 'Patient', render: row => lookup?.get(row.patient_id) || 'Patient appointment' },
      { title: 'Date', render: row => dateLabel(row.starts_at, workspace.timezone) },
      { title: 'Time', render: row => timeLabel(row.starts_at, workspace.timezone) },
      { title: 'Status', render: row => <Badge value={row.status} /> },
    ]} />
  </Panel>
}

function ClinicOverview({ workspace, report }: { workspace: Workspace; report: boolean }) {
  const today = dayKey(new Date(), workspace.timezone)
  const todayMonth = today.slice(0, 7)
  const [month, setMonth] = useState(todayMonth)
  const [week, setWeek] = useState<number | null>(null)
  const data = useMonthAppointments(month, workspace)
  const todayReport = useMonthAppointments(todayMonth, workspace, month !== todayMonth)
  const clinicId = workspace.clinic?.id
  const clinicAdmin = workspace.role === 'clinic_admin'
  const doctor = workspace.role === 'doctor'
  const loadStaff = useCallback((signal: AbortSignal) => allPages<ClinicStaff>(`/clinics/${clinicId}/staff`, {}, signal), [clinicId])
  const staff = useResource(clinicAdmin ? loadStaff : null)
  const loadRevenue = useCallback(async (signal: AbortSignal) => {
    const range = monthRange(month)
    const rows = await allPages<Payment>('/payments', { clinic_id: clinicId, status: 'verified', verified_from: range.starts_from, verified_before: range.starts_before }, signal)
    return rows.filter(row => row.verified_at && dayKey(row.verified_at, workspace.timezone).startsWith(`${month}-`))
  }, [clinicId, month, workspace.timezone])
  const revenue = useResource(clinicAdmin ? loadRevenue : null)
  const title = report ? (clinicAdmin ? 'Clinic reports' : 'Appointment reports') : (clinicAdmin ? 'Clinic overview' : doctor ? 'Doctor overview' : 'Staff overview')
  const todayState = month === todayMonth ? data.state : todayReport.state
  const todayRows = todayState.status === 'ready' ? todayState.data.filter(row => row.status !== 'cancelled' && dayKey(row.starts_at, workspace.timezone) === today) : null

  return <>
    <PageHeading title={title} description={report ? 'Review appointment activity and outcomes for the selected month.' : `${workspace.clinic?.name} · ${dateLabel(new Date(), workspace.timezone, { weekday: 'long', month: 'long' })}`}
      actions={<div className="dashboard-toolbar"><MonthField month={month} onChange={next => { setMonth(next); setWeek(null) }} />{!report && <a className="button button-primary" href={doctor ? '#prescriptions' : '#calendar'}>{doctor ? <ClipboardPlus size={17} /> : <CalendarDays size={17} />}{doctor ? 'Prescriptions' : 'Open calendar'}</a>}</div>} />
    <Result state={data.state} retry={data.retry}>{rows => {
      const completed = rows.filter(row => row.status === 'completed').length
      const outcomes = rows.filter(row => ['cancelled', 'completed', 'no_show'].includes(row.status)).length
      const collection = revenue.state.status === 'ready' ? revenue.state.data.reduce((sum, row) => sum + row.amount_paise, 0) : null
      const activeDoctors = staff.state.status === 'ready' ? staff.state.data.filter(row => row.role === 'doctor' && row.is_active && row.doctor_active).length : null
      return <>
        <div className="metrics-grid metrics-dense">
          <Metric label="Total appointments" value={rows.length} note={monthLabel(month)} icon={<CalendarDays size={20} />} />
          <Metric label="Patients booked" value={new Set(rows.filter(row => row.status !== 'cancelled').map(row => row.patient_id)).size} note="Unique patients this month" color="teal" icon={<UsersRound size={20} />} />
          <Metric label="Today's appointments" value={todayRows?.length ?? '—'} note={workspace.timezone} icon={<Clock3 size={20} />} />
          <Metric label="Upcoming confirmed" value={rows.filter(row => row.status === 'confirmed' && Date.parse(row.starts_at) >= Date.now()).length} note="Awaiting the appointment this month" color="amber" icon={<CalendarCheck size={20} />} />
          <Metric label="Completion rate" value={outcomes ? `${Math.round(completed * 100 / outcomes)}%` : '—'} note={`${completed} completed · ${outcomes} resolved`} color="teal" />
          {clinicAdmin && <><Metric label="Active doctors" value={activeDoctors ?? '—'} color="violet" icon={<Stethoscope size={20} />} /><Metric label="Verified booking revenue" value={collection === null ? '—' : rupees(collection)} note={monthLabel(month)} color="teal" icon={<CircleDollarSign size={20} />} /></>}
        </div>
        <div className="split-grid">
          <Panel title="Appointment activity" description={monthLabel(month)}><AppointmentChart rows={rows} month={month} timezone={workspace.timezone} selected={week} select={index => setWeek(value => value === index ? null : index)} /></Panel>
          {todayState.status === 'error' ? <Panel title="Schedule"><Result state={todayState} retry={month === todayMonth ? data.retry : todayReport.retry}>{() => null}</Result></Panel> : <AppointmentsNow workspace={workspace} todayRows={todayRows} />}
        </div>
        {clinicAdmin && revenue.state.status === 'error' && <Panel title="Booking revenue"><Result state={revenue.state} retry={revenue.retry}>{() => null}</Result></Panel>}
        {clinicAdmin && staff.state.status === 'error' && <Panel title="Active doctors"><Result state={staff.state} retry={staff.retry}>{() => null}</Result></Panel>}
        <AppointmentTable rows={rows} workspace={workspace} week={week} onClear={() => setWeek(null)} />
        {!report && <div className="split-grid">
          <Panel title="Recent appointment activity"><ul className="activity-list">{rows.slice().sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at)).slice(0, 4).map(row => <li key={row.id}><span className="activity-icon"><Activity size={17} /></span><div><strong>Appointment updated</strong><small>{dateLabel(row.updated_at, workspace.timezone)}</small></div><Badge value={row.status} /></li>)}</ul>{!rows.length && <Empty title="No recent appointment activity" />}</Panel>
          <Panel title="Quick actions"><div className="dashboard-links"><a className="button button-secondary" href="#patients"><UsersRound size={17} />Find a patient</a>
            {clinicAdmin && <a className="button button-secondary" href="#clinic-staff"><Stethoscope size={17} />View clinic staff</a>}
            {doctor && <a className="button button-secondary" href="#medical-records"><ClipboardPlus size={17} />Open medical records</a>}
            {(clinicAdmin || doctor) && <a className="button button-secondary" href="#reports"><Activity size={17} />View reports</a>}
          </div></Panel>
        </div>}
      </>
    }}</Result>
  </>
}

export function Overview({ workspace, report = false }: { workspace: Workspace; report?: boolean }) {
  return workspace.role === 'super_admin' ? <PlatformOverview report={report} workspace={workspace} /> : <ClinicOverview workspace={workspace} report={report} />
}
