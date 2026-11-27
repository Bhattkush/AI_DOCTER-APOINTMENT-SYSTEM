import { BarChart3, Bell, Building2, CalendarDays, ChevronDown, CircleDollarSign, ClipboardPlus, Contact, FileHeart, Layers3, LayoutDashboard, LogOut, Menu, PanelLeftClose, PanelLeftOpen, Search, Settings2, ShieldCheck, Stethoscope, UsersRound, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { signOut } from '../lib/api'
import { initials } from '../lib/dates'
import { roleLabels } from '../lib/types'
import type { Account, Clinic, Notification, Page, StaffRole, Workspace } from '../lib/types'
import { useEndpoint } from '../lib/useResource'
import { Brand, IconButton } from './ui'
import { Notifications } from './Notifications'
import { Disclosure, PortalSearch, ThemeControl } from './PortalChrome'

export const navigation = {
  overview: { label: 'Dashboard', icon: LayoutDashboard },
  calendar: { label: 'Appointments', icon: CalendarDays },
  doctors: { label: 'Doctors', icon: Stethoscope },
  patients: { label: 'Patients', icon: UsersRound },
  prescriptions: { label: 'Prescriptions', icon: ClipboardPlus },
  'medical-records': { label: 'Medical records', icon: FileHeart },
  payments: { label: 'Payments', icon: CircleDollarSign },
  clinics: { label: 'Clinics', icon: Building2 },
  staff: { label: 'Staff management', icon: ShieldCheck },
  'clinic-staff': { label: 'Clinic staff', icon: Contact },
  subscriptions: { label: 'Subscriptions', icon: Layers3 },
  reports: { label: 'Reports', icon: BarChart3 },
  settings: { label: 'Settings', icon: Settings2 },
  specializations: { label: 'Specializations', icon: Settings2 },
} as const

export type View = keyof typeof navigation

export const roleViews: Record<StaffRole, View[]> = {
  super_admin: ['overview', 'clinics', 'staff', 'subscriptions', 'specializations', 'reports', 'settings'],
  clinic_admin: ['overview', 'calendar', 'doctors', 'patients', 'payments', 'clinic-staff', 'clinics', 'reports', 'settings'],
  doctor: ['overview', 'calendar', 'patients', 'prescriptions', 'medical-records', 'reports', 'settings'],
  staff: ['overview', 'calendar', 'patients', 'settings'],
}

export function Shell({ account, workspace, roles, clinics, view, onRole, onClinic, children }: {
  account: Account; workspace: Workspace; roles: StaffRole[]; clinics: Clinic[]; view: View;
  onRole: (role: StaffRole) => void; onClinic: (id: string) => void; children: ReactNode
}) {
  const [menu, setMenu] = useState(false)
  const [notifications, setNotifications] = useState(false)
  const [search, setSearch] = useState(false)
  const menuTrigger = useRef<HTMLButtonElement>(null)
  const drawer = useRef<HTMLElement>(null)
  const [collapsed, setCollapsed] = useState(() => {
    try { return localStorage.getItem('mediconnect.sidebar') === 'collapsed' } catch { return false }
  })
  const unread = useEndpoint<Page<Notification>>('/notifications?limit=1&unread_only=true')
  const hasUnread = unread.state.status === 'ready' && unread.state.data.items.length > 0
  const name = account.display_name || account.email || 'Staff account'
  const views = roleViews[workspace.role]

  function closeMenu() {
    setMenu(false)
    requestAnimationFrame(() => menuTrigger.current?.focus())
  }

  useEffect(() => {
    if (!menu) return
    const frame = requestAnimationFrame(() => drawer.current?.querySelector<HTMLElement>('button')?.focus())
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        closeMenu()
      }
      if (event.key !== 'Tab') return
      const controls = drawer.current?.querySelectorAll<HTMLElement>('a[href], button')
      if (!controls?.length) return
      const first = controls[0]
      const last = controls[controls.length - 1]
      if (!drawer.current?.contains(document.activeElement) || document.activeElement === (event.shiftKey ? first : last)) {
        event.preventDefault()
        const next = event.shiftKey ? last : first
        next.focus()
      }
    }
    document.addEventListener('keydown', handleKey)
    return () => {
      cancelAnimationFrame(frame)
      document.removeEventListener('keydown', handleKey)
    }
  }, [menu])
  useEffect(() => {
    const narrow = window.matchMedia('(max-width: 900px)')
    const resize = () => { if (!narrow.matches) setMenu(false) }
    narrow.addEventListener('change', resize)
    const shortcut = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k' && !document.querySelector('dialog[open], #workspace-sidebar.is-open')) {
        event.preventDefault(); setSearch(true)
      }
    }
    document.addEventListener('keydown', shortcut)
    return () => { narrow.removeEventListener('change', resize); document.removeEventListener('keydown', shortcut) }
  }, [])

  function toggleSidebar() {
    setCollapsed(!collapsed)
    try { localStorage.setItem('mediconnect.sidebar', collapsed ? 'expanded' : 'collapsed') } catch {}
  }

  return <div className={`shell ${collapsed ? 'sidebar-compact' : ''}`}>
    <a className="skip-link" tabIndex={menu ? -1 : undefined} href="#main-content" onClick={event => { event.preventDefault(); document.getElementById('main-content')?.focus() }}>Skip to content</a>
    {menu && <button className="sidebar-backdrop" tabIndex={-1} type="button" aria-label="Close navigation" onClick={closeMenu} />}
    <aside ref={drawer} id="workspace-sidebar" className={`sidebar ${menu ? 'is-open' : ''}`} aria-label="Workspace sidebar" role={menu ? 'dialog' : undefined} aria-modal={menu || undefined}>
      <div className="sidebar-brand"><Brand compact /><div className="mobile-only"><IconButton label="Close menu" onClick={closeMenu}><X size={20} /></IconButton></div></div>
      <div className="workspace-chip"><div className="workspace-icon"><Building2 size={18} /></div><div><strong>{workspace.clinic?.name || 'MediConnect AI'}</strong><small>{roleLabels[workspace.role]}</small></div></div>
      <nav aria-label="Workspace navigation" className="navigation">
        {views.map(route => {
          const { label, icon: Icon } = navigation[route]
          return <a href={`#${route}`} key={route} title={label} aria-current={view === route ? 'page' : undefined} onClick={() => { if (menu) closeMenu() }}><Icon size={19} aria-hidden="true" /><span>{label}</span></a>
        })}
      </nav>
      <div className="sidebar-footer"><div className="avatar" aria-hidden="true">{initials(name)}</div><div className="account-preview"><strong>{name}</strong><small>{roleLabels[workspace.role]}</small></div><IconButton label="Sign out" onClick={() => void signOut()}><LogOut size={18} /></IconButton></div>
    </aside>
    <div className="main-column" inert={menu || undefined}>
      <header className="topbar">
        <div className="breadcrumbs"><div className="mobile-only"><button ref={menuTrigger} className="icon-button" type="button" aria-label="Open navigation" aria-controls="workspace-sidebar" aria-expanded={menu} onClick={() => setMenu(true)}><Menu size={21} /></button></div><div className="desktop-only"><IconButton label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} onClick={toggleSidebar}>{collapsed ? <PanelLeftOpen size={18} /> : <PanelLeftClose size={18} />}</IconButton></div><span className="crumb-root">Workspace <span>/</span></span><strong>{navigation[view].label}</strong></div>
        <div className="topbar-actions">
          <button type="button" className="header-search" aria-label="Search workspace" onClick={() => setSearch(true)}><Search size={18} aria-hidden="true" /><span>Search workspace</span><kbd>Ctrl K</kbd></button>
          <ThemeControl />
          <div className="notification-trigger"><IconButton label={hasUnread ? 'Notifications, unread messages' : 'Notifications'} onClick={() => setNotifications(true)}><Bell size={20} /></IconButton>{hasUnread && <i aria-hidden="true" />}</div>
          <Disclosure label="Account menu" className="account-menu" trigger={<><span className="avatar" aria-hidden="true">{initials(name)}</span><ChevronDown className="account-caret" size={15} aria-hidden="true" /></>}>{close => <>
            <div className="profile-heading"><strong>{name}</strong><small>{roleLabels[workspace.role]}</small></div>
            {roles.length > 1 && <label className="field"><span>Workspace role</span><select value={workspace.role} onChange={event => { onRole(event.target.value as StaffRole); close() }}>{roles.map(role => <option key={role} value={role}>{roleLabels[role]}</option>)}</select></label>}
            {clinics.length > 1 && <label className="field"><span>Active clinic</span><select value={workspace.clinic?.id || ''} onChange={event => { onClinic(event.target.value); close() }}>{clinics.map(clinic => <option key={clinic.id} value={clinic.id}>{clinic.name}</option>)}</select></label>}
            <a href="#settings" onClick={close}><Settings2 size={16} />Account settings</a><button type="button" onClick={() => { close(); void signOut() }}><LogOut size={16} />Sign out</button>
          </>}</Disclosure>
        </div>
      </header>
      <main className="main-content" id="main-content" tabIndex={-1}><div className="view-content" key={view}>{children}</div></main>
    </div>
    {notifications && <Notifications timezone={workspace.timezone} onClose={() => setNotifications(false)} onRead={unread.retry} />}
    {search && <PortalSearch routes={views.map(id => ({ id, label: navigation[id].label }))} workspace={workspace} onClose={() => setSearch(false)} />}
  </div>
}
