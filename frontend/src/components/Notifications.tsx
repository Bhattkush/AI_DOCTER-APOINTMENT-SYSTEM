import { Bell } from 'lucide-react'
import { useState } from 'react'
import { messageOf, pathFor, write } from '../lib/api'
import { dateLabel, timeLabel } from '../lib/dates'
import type { Notification, Page } from '../lib/types'
import { useEndpoint } from '../lib/useResource'
import { Button, Dialog, Empty, ErrorState, Pager, Result } from './ui'

export function Notifications({ onClose, onRead, timezone }: { onClose: () => void; onRead: () => void; timezone: string }) {
  const [offset, setOffset] = useState(0)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState('')
  const { state, retry } = useEndpoint<Page<Notification>>(pathFor('/notifications', { limit: 10, offset }))

  async function markRead(id: string) {
    setBusy(id)
    setError('')
    try { await write(`/notifications/${id}/read`, 'POST'); retry(); onRead() }
    catch (failure) { setError(messageOf(failure)) }
    finally { setBusy(null) }
  }

  return <Dialog title="Notifications" onClose={onClose} busy={busy !== null}>
    <div className="dialog-body">{error && <ErrorState message={error} />}
      <Result state={state} retry={retry}>{page => <>
        {page.items.length ? <ul className="notification-list">{page.items.map(item => <li key={item.id}><div className="workspace-icon"><Bell size={17} /></div><div><p>{item.message}</p><small>{dateLabel(item.created_at, timezone)}, {timeLabel(item.created_at, timezone)}</small></div>{!item.read_at && <Button variant="secondary" busy={busy === item.id} disabled={busy !== null} onClick={() => void markRead(item.id)}>Mark read</Button>}</li>)}</ul> : <Empty title="No notifications" detail="Updates for your account will appear here." />}
        <Pager page={page} onChange={setOffset} />
      </>}</Result>
    </div>
  </Dialog>
}
