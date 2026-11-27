import { CircleDollarSign, CreditCard, ShieldCheck } from 'lucide-react'
import { useState } from 'react'
import { pathFor } from '../lib/api'
import { dateLabel } from '../lib/dates'
import type { Page, Payment, Permission, Workspace } from '../lib/types'
import { useEndpoint } from '../lib/useResource'
import { usePatientNames } from '../lib/workspaceData'
import { Badge, PageHeading, Panel, Pager, Result, Table } from '../components/ui'

function PaidOrders({ workspace }: { workspace: Workspace }) {
  const [offset, setOffset] = useState(0)
  const { state, retry } = useEndpoint<Page<Payment>>(pathFor('/payments', { clinic_id: workspace.clinic?.id, limit: 15, offset }))
  const rows = state.status === 'ready' ? state.data.items : []
  const names = usePatientNames(rows.map(row => row.patient_id), workspace)
  const lookup = names.state.status === 'ready' ? names.state.data : null
  return <Result state={state} retry={retry}>{page => <>
    <Table label="Clinic payments" rows={page.items} empty="No clinic payments yet" columns={[
      { title: 'Order', render: row => <div className="record-name"><div className="activity-icon"><CircleDollarSign size={18} /></div><div><strong>{lookup?.get(row.patient_id) || 'Clinic checkout'}</strong><small className="mono">{row.razorpay_order_id}</small></div></div> },
      { title: 'Created', render: row => dateLabel(row.created_at, workspace.timezone, { year: 'numeric' }) },
      { title: 'Amount', render: row => new Intl.NumberFormat('en-IN', { style: 'currency', currency: row.currency, maximumFractionDigits: 2 }).format(row.amount_paise / 100) },
      { title: 'Status', render: row => <Badge value={row.status} /> },
      { title: 'Verified on', render: row => row.verified_at ? dateLabel(row.verified_at, workspace.timezone, { year: 'numeric' }) : '—' },
    ]} /><Pager page={page} onChange={setOffset} />
  </>}</Result>
}

function ClinicPermissions({ workspace }: { workspace: Workspace }) {
  const [offset, setOffset] = useState(0)
  const [active, setActive] = useState(false)
  const { state, retry } = useEndpoint<Page<Permission>>(pathFor('/clinic-permissions', { clinic_id: workspace.clinic?.id, limit: 15, offset, active_only: active }))
  const rows = state.status === 'ready' ? state.data.items : []
  const names = usePatientNames(rows.map(row => row.patient_id), workspace)
  const lookup = names.state.status === 'ready' ? names.state.data : null
  return <>
    <div className="panel-paragraph"><label className="checkbox-field"><input type="checkbox" checked={active} onChange={event => { setActive(event.target.checked); setOffset(0) }} />Active permissions only</label></div>
    <Result state={state} retry={retry}>{page => <>
      <Table label="Booking permissions" rows={page.items} empty="No booking permissions found" columns={[
        { title: 'Patient', render: row => <div className="record-name"><div className="activity-icon"><ShieldCheck size={18} /></div><strong>{lookup?.get(row.patient_id) || 'Clinic booking access'}</strong></div> },
        { title: 'Granted', render: row => dateLabel(row.granted_at, workspace.timezone, { year: 'numeric' }) },
        { title: 'Expires', render: row => dateLabel(row.expires_at, workspace.timezone, { year: 'numeric' }) },
        { title: 'Status', render: row => <Badge value={Date.parse(row.expires_at) <= Date.now() ? 'expired' : 'active'} /> },
      ]} /><Pager page={page} onChange={setOffset} />
    </>}</Result>
  </>
}

export function Payments({ workspace }: { workspace: Workspace }) {
  const [tab, setTab] = useState<'payments' | 'permissions'>('payments')
  return <>
    <PageHeading title="Payments" description={`Review Razorpay orders and verified booking access for ${workspace.clinic?.name}.`} />
    <div className="segmented" aria-label="Payment view">
      <button type="button" aria-pressed={tab === 'payments'} onClick={() => setTab('payments')}><CreditCard size={18} />Transactions</button>
      <button type="button" aria-pressed={tab === 'permissions'} onClick={() => setTab('permissions')}><ShieldCheck size={18} />Booking access</button>
    </div>
    <Panel title={tab === 'payments' ? 'Payment transactions' : 'Clinic booking permissions'} description={tab === 'permissions' ? 'Access is granted after verification and expires after 15 days.' : undefined}>
      {tab === 'payments' ? <PaidOrders workspace={workspace} /> : <ClinicPermissions workspace={workspace} />}
    </Panel>
  </>
}
