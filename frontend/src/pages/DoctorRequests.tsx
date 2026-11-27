import { useState } from 'react'
import { pathFor, write } from '../lib/api'
import type { Clinic, Page, Row, Specialization } from '../lib/types'
import { useEndpoint } from '../lib/useResource'
import { Badge, Button, Field, FormDialog, Pager, Panel, Result, Table } from '../components/ui'

type Decision = 'approved' | 'rejected'
interface DoctorRequest extends Row {
  display_name: string
  email: string
  contact_phone: string
  status: 'pending' | Decision
}

export function DoctorRequests({ clinics, specializations, refreshRoster }: {
  clinics: Clinic[]; specializations: Specialization[]; refreshRoster: () => void
}) {
  const settings = useEndpoint<{ enabled: boolean }>('/doctor-registration')
  const [status, setStatus] = useState('pending')
  const [offset, setOffset] = useState(0)
  const [toggle, setToggle] = useState<boolean | null>(null)
  const [review, setReview] = useState<{ request: DoctorRequest; decision: Decision } | null>(null)
  const requests = useEndpoint<Page<DoctorRequest>>(pathFor('/admin/doctor-registration/requests', { status, offset, limit: 10 }))

  return <Panel title="Doctor registration" description="Review applications before granting doctor access.">
    <Result state={settings.state} retry={settings.retry}>{({ enabled }) => <div className="flex flex-wrap items-center gap-3 mb-4">
      <Badge value={enabled ? 'active' : 'inactive'} />
      <Button variant="secondary" onClick={() => setToggle(!enabled)}>{enabled ? 'Close self-registration' : 'Enable self-registration'}</Button>
      {enabled && <a className="text-link" href="#doctor-registration" target="_blank" rel="noopener noreferrer">Open application page</a>}
    </div>}</Result>
    <Field label="Request status"><select value={status} onChange={event => { setStatus(event.target.value); setOffset(0) }}>
      <option value="pending">Pending</option><option value="approved">Approved</option><option value="rejected">Rejected</option>
    </select></Field>
    <Result state={requests.state} retry={requests.retry}>{page => <>
      <Table label="Doctor applications" rows={page.items} empty="No requests in this view" columns={[
        { title: 'Applicant', render: row => <div className="record-name"><div><strong>{row.display_name}</strong><small>{row.email}</small><small>{row.contact_phone}</small></div></div> },
        { title: 'Status', render: row => <Badge value={row.status} /> },
        { title: 'Actions', render: row => row.status === 'pending' ? <div className="flex flex-wrap gap-2">
          <Button variant="secondary" disabled={!clinics.length} onClick={() => setReview({ request: row, decision: 'approved' })}>Approve</Button>
          <Button variant="secondary" onClick={() => setReview({ request: row, decision: 'rejected' })}>Reject</Button>
        </div> : '—' },
      ]} /><Pager page={page} onChange={setOffset} />
    </>}</Result>
    {toggle !== null && <FormDialog title={toggle ? 'Enable doctor self-registration' : 'Close doctor self-registration'}
      submitLabel={toggle ? 'Enable registration' : 'Close registration'} onClose={() => setToggle(null)} onSubmit={async () => {
        await write('/admin/doctor-registration/settings', 'PUT', { enabled: toggle })
        settings.retry()
      }}><p>{toggle ? 'Doctors can submit an application and confirm their email. An administrator approves each application and assigns a clinic.' : 'Existing applications remain available for review.'}</p></FormDialog>}
    {review && <FormDialog title={review.decision === 'approved' ? 'Approve doctor request' : 'Reject doctor request'}
      submitLabel={review.decision === 'approved' ? 'Approve request' : 'Reject request'} danger={review.decision === 'rejected'}
      onClose={() => setReview(null)} onSubmit={async form => {
        await write(`/admin/doctor-registration/requests/${review.request.id}/review`, 'POST', {
          decision: review.decision, clinic_id: form.get('clinic_id') || null, specialization_id: form.get('specialization_id') || null,
        })
        setOffset(0); requests.retry(); refreshRoster()
      }}>
      <p>{review.request.display_name} · {review.request.email}</p>
      {review.decision === 'approved' && <>
        <Field label="Clinic"><select name="clinic_id" required defaultValue=""><option value="" disabled>Select a clinic</option>{clinics.map(clinic => <option key={clinic.id} value={clinic.id}>{clinic.name}</option>)}</select></Field>
        <Field label="Specialization (optional)"><select name="specialization_id"><option value="">No specialization selected</option>{specializations.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></Field>
      </>}
    </FormDialog>}
  </Panel>
}
