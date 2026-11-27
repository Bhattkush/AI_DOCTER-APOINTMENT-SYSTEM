import { Activity, AlertCircle, ChevronLeft, ChevronRight, HeartPulse, Inbox, LoaderCircle, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { messageOf } from '../lib/api'
import type { Page } from '../lib/types'
import type { Load } from '../lib/useResource'
import { useToast } from './Toast'

export function Brand({ compact = false }: { compact?: boolean }) {
  return <div className={`brand ${compact ? 'brand-compact' : ''}`}>
    <div className="brand-mark"><HeartPulse aria-hidden="true" strokeWidth={2.2} /></div>
    <div><span>MediConnect <b>AI</b></span><small>Clinical Workspace</small></div>
  </div>
}

export function Button({ children, onClick, variant = 'primary', type = 'button', disabled, busy }: {
  children: ReactNode; onClick?: () => void; variant?: 'primary' | 'secondary' | 'danger';
  type?: 'button' | 'submit'; disabled?: boolean; busy?: boolean
}) {
  return <button className={`button button-${variant}`} type={type} onClick={onClick} disabled={disabled || busy} aria-busy={busy}>
    {busy && <LoaderCircle className="spinner" size={17} aria-hidden="true" />}{children}
  </button>
}

export function IconButton({ label, onClick, children, disabled }: {
  label: string; onClick: () => void; children: ReactNode; disabled?: boolean
}) {
  return <button type="button" className="icon-button" aria-label={label} title={label} onClick={onClick} disabled={disabled}>{children}</button>
}

export function PageHeading({ title, description, actions }: { title: string; description?: string; actions?: ReactNode }) {
  return <header className="page-heading"><div><h1 tabIndex={-1}>{title}</h1>{description && <p>{description}</p>}</div>{actions && <div className="heading-actions">{actions}</div>}</header>
}

export function Panel({ title, description, actions, children, className = '' }: {
  title: string; description?: string; actions?: ReactNode; children: ReactNode; className?: string
}) {
  return <section className={`panel ${className}`}>
    <header className="panel-heading"><div><h2>{title}</h2>{description && <p>{description}</p>}</div>{actions}</header>
    {children}
  </section>
}

export function Empty({ title, detail, action }: { title: string; detail?: string; action?: ReactNode }) {
  return <div className="empty-state"><div className="empty-icon"><Inbox aria-hidden="true" size={23} /></div><h3>{title}</h3>{detail && <p>{detail}</p>}{action}</div>
}

export function Loading({ label = 'Loading', compact = false }: { label?: string; compact?: boolean }) {
  return <div role="status" className={`loading-state ${compact ? 'compact' : ''}`}><LoaderCircle size={20} className="spinner" aria-hidden="true" /><span>{label}…</span></div>
}

export function ErrorState({ message, retry }: { message: string; retry?: () => void }) {
  return <div className="error-state" role="alert"><AlertCircle size={19} aria-hidden="true" /><div><strong>Something went wrong</strong><p>{message}</p></div>{retry && <Button variant="secondary" onClick={retry}>Try again</Button>}</div>
}

export function Result<T>({ state, retry, children }: { state: Load<T>; retry: () => void; children: (data: T) => ReactNode }) {
  if (state.status === 'loading') return <div className="skeleton-grid" role="status"><span className="sr-only">Loading…</span><i /><i /><i /><i /></div>
  if (state.status === 'error') return <ErrorState message={state.message} retry={retry} />
  return children(state.data)
}

const statusLabels: Record<string, string> = { no_show: 'No-show', confirmed: 'Confirmed', completed: 'Completed', cancelled: 'Cancelled', pending: 'Pending', verified: 'Verified', active: 'Active', inactive: 'Inactive', open: 'Open', closed: 'Closed', expired: 'Expired', trialing: 'Trialing', past_due: 'Past due' }

export function Badge({ value }: { value: string }) {
  return <span className={`badge badge-${value}`}><i aria-hidden="true" />{statusLabels[value] || value}</span>
}

export interface Column<T> { title: string; render: (item: T) => ReactNode }

export function Table<T extends { id: string }>({ rows, columns, label, empty = 'No records found' }: {
  rows: T[]; columns: Column<T>[]; label: string; empty?: string
}) {
  if (!rows.length) return <Empty title={empty} />
  return <div className="table-scroll" role="region" aria-label={`${label} table`} tabIndex={0}><table aria-label={label}>
    <thead><tr>{columns.map(column => <th key={column.title} scope="col">{column.title}</th>)}</tr></thead>
    <tbody>{rows.map(row => <tr key={row.id}>{columns.map(column => <td key={column.title} data-label={column.title}>{column.render(row)}</td>)}</tr>)}</tbody>
  </table></div>
}

export function Pager({ page, onChange }: { page: Page<unknown>; onChange: (offset: number) => void }) {
  if (!page.offset && !page.has_more) return null
  return <div className="pager"><span>{page.items.length ? `Showing ${page.offset + 1}–${page.offset + page.items.length}` : 'No results on this page'}</span>
    <div className="flex gap-2"><IconButton label="Previous page" disabled={page.offset === 0} onClick={() => onChange(Math.max(0, page.offset - page.limit))}><ChevronLeft size={18} /></IconButton>
    <IconButton label="Next page" disabled={!page.has_more} onClick={() => onChange(page.offset + page.limit)}><ChevronRight size={18} /></IconButton></div>
  </div>
}

export function Dialog({ title, onClose, children, busy = false }: { title: string; onClose: () => void; children: ReactNode; busy?: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const modal = dialog.current
    const trigger = document.activeElement instanceof HTMLElement ? document.activeElement : null
    if (modal && !modal.open) modal.showModal()
    return () => {
      if (modal?.open) modal.close()
      if (trigger?.isConnected && !document.querySelector('dialog[open]')) trigger.focus({ preventScroll: true })
    }
  }, [])
  return <dialog ref={dialog} aria-label={title} className="dialog" onCancel={event => { event.preventDefault(); if (!busy) onClose() }}>
    <div className="dialog-heading"><h2>{title}</h2><IconButton label="Close dialog" disabled={busy} onClick={onClose}><X size={20} /></IconButton></div>
    {children}
  </dialog>
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return <label className="field"><span>{label}</span>{children}{hint && <small>{hint}</small>}</label>
}

export function FormDialog({ title, submitLabel, onClose, onSubmit, children, danger = false, successMessage = 'Changes saved.' }: {
  title: string; submitLabel: string; onClose: () => void; onSubmit: (form: FormData) => Promise<unknown>; children: ReactNode; danger?: boolean; successMessage?: string
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const toast = useToast()
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    setBusy(true)
    try { await onSubmit(new FormData(event.currentTarget)); onClose(); if (successMessage) toast(successMessage) }
    catch (failure) { setError(messageOf(failure)) }
    finally { setBusy(false) }
  }
  return <Dialog title={title} onClose={onClose} busy={busy}>
    <form onSubmit={submit} className="dialog-form">
      <fieldset disabled={busy}>{children}</fieldset>
      {error && <p className="form-error" role="alert"><AlertCircle size={16} />{error}</p>}
      <div className="dialog-actions"><Button variant="secondary" disabled={busy} onClick={onClose}>Close</Button><Button variant={danger ? 'danger' : 'primary'} busy={busy} type="submit">{submitLabel}</Button></div>
    </form>
  </Dialog>
}

export function Centered({ children }: { children: ReactNode }) {
  return <main className="centered"><Brand />{children}</main>
}

export function Metric({ label, value, icon, note, color = 'blue' }: { label: string; value: number | string; icon?: ReactNode; note?: string; color?: 'blue' | 'teal' | 'violet' | 'amber' }) {
  return <article className="metric"><div className={`metric-icon ${color}`}>{icon ?? <Activity size={21} />}</div><span>{label}</span><strong>{typeof value === 'number' ? new Intl.NumberFormat('en-IN').format(value) : value}</strong>{note && <small className="metric-note">{note}</small>}</article>
}
