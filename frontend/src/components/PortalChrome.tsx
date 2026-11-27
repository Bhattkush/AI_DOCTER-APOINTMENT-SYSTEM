import { Check, Monitor, Moon, Search, Sun } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { pathFor } from '../lib/api'
import { setTheme, useTheme } from '../lib/theme'
import type { Theme } from '../lib/theme'
import { scopeFor } from '../lib/dates'
import type { Page, Patient, Workspace } from '../lib/types'
import { useEndpoint } from '../lib/useResource'
import { Dialog, ErrorState, Loading } from './ui'

export function Disclosure({ label, trigger, children, className = '' }: {
  label: string; trigger: ReactNode; children: (close: () => void) => ReactNode; className?: string
}) {
  const ref = useRef<HTMLDetailsElement>(null)
  const summary = useRef<HTMLElement>(null)
  const close = () => { if (ref.current) ref.current.open = false }
  useEffect(() => {
    const onPointer = (event: PointerEvent) => {
      if (!ref.current?.contains(event.target as Node)) close()
    }
    document.addEventListener('pointerdown', onPointer)
    return () => document.removeEventListener('pointerdown', onPointer)
  }, [])
  return <details className={`disclosure ${className}`} ref={ref} onKeyDown={event => {
    if (event.key === 'Escape') { close(); summary.current?.focus(); event.stopPropagation() }
  }} onBlur={event => { if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) close() }}>
    <summary ref={summary} aria-label={label} title={label}>{trigger}</summary>
    <div className="disclosure-panel">{children(close)}</div>
  </details>
}

const themes = [{ value: 'light', label: 'Light', icon: Sun }, { value: 'dark', label: 'Dark', icon: Moon }, { value: 'system', label: 'System', icon: Monitor }] as const

export function ThemeOptions({ onSelect }: { onSelect?: () => void }) {
  const current = useTheme()
  return <div className="theme-options" aria-label="Appearance">
    {themes.map(({ value, label, icon: Icon }) => <button key={value} type="button" aria-pressed={current === value} onClick={() => { setTheme(value); onSelect?.() }}><Icon size={17} aria-hidden="true" /><span>{label}</span>{current === value && <Check size={16} aria-hidden="true" />}</button>)}
  </div>
}

export function ThemeControl() {
  const value: Theme = useTheme()
  const Icon = themes.find(theme => theme.value === value)?.icon ?? Monitor
  return <Disclosure label="Appearance" className="theme-control" trigger={<Icon size={18} aria-hidden="true" />}>{close => <ThemeOptions onSelect={close} />}</Disclosure>
}

export function PortalSearch({ routes, workspace, onClose }: { routes: { id: string; label: string }[]; workspace: Workspace; onClose: () => void }) {
  const [value, setValue] = useState('')
  const [query, setQuery] = useState('')
  const search = useRef<HTMLInputElement>(null)
  useEffect(() => { queueMicrotask(() => search.current?.focus()) }, [])
  useEffect(() => {
    const timeout = window.setTimeout(() => setQuery(value.trim()), 200)
    return () => window.clearTimeout(timeout)
  }, [value])
  const patientSearch = routes.some(route => route.id === 'patients') && workspace.clinic && query.length >= 2 && query === value.trim()
  const { state, retry } = useEndpoint<Page<Patient>>(patientSearch ? pathFor('/patients', { ...scopeFor(workspace), q: query, limit: 5 }) : null)
  const found = routes.filter(route => route.label.toLowerCase().includes(value.trim().toLowerCase()))
  return <Dialog title="Search workspace" onClose={onClose}>
    <div className="dialog-body search-dialog">
      <label className="input-icon"><span className="sr-only">Search pages or patients</span><Search size={18} aria-hidden="true" /><input ref={search} type="search" value={value} onChange={event => setValue(event.target.value)} maxLength={100} placeholder={workspace.clinic ? 'Find a page or patient' : 'Find a page'} /></label>
      {found.length > 0 && <div className="search-results"><h3>Pages</h3>{found.map(route => <a key={route.id} href={`#${route.id}`} onClick={onClose}>{route.label}</a>)}</div>}
      {patientSearch && (state.status === 'loading' ? <Loading compact label="Searching patients" /> : state.status === 'error' ? <ErrorState message={state.message} retry={retry} /> : state.data.items.length > 0 && <div className="search-results"><h3>Patients</h3>{state.data.items.map(patient => <a key={patient.id} href={`#patients?patient=${encodeURIComponent(patient.id)}`} onClick={onClose}>{patient.display_name}</a>)}</div>)}
      {found.length === 0 && (!patientSearch || (state.status === 'ready' && !state.data.items.length)) && <p className="context-line mt-4">No results found.</p>}
    </div>
  </Dialog>
}
