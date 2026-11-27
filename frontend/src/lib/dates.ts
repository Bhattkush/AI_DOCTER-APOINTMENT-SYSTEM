import type { Workspace } from './types'

export const defaultTimezone = 'Asia/Kolkata'

export function validTimezone(value: string | undefined) {
  if (value) {
    try { new Intl.DateTimeFormat('en-IN', { timeZone: value }); return value } catch { /* Use the workspace default. */ }
  }
  return defaultTimezone
}

export function dayKey(value: string | Date, timezone: string) {
  const values = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date(value))
  const part = (name: string) => values.find(item => item.type === name)?.value
  return `${part('year')}-${part('month')}-${part('day')}`
}

export function dateLabel(value: string | Date, timezone: string, options: Intl.DateTimeFormatOptions = {}) {
  return new Intl.DateTimeFormat('en-IN', { timeZone: timezone, day: 'numeric', month: 'short', ...options }).format(new Date(value))
}

export function timeLabel(value: string, timezone: string) {
  return new Intl.DateTimeFormat('en-IN', { timeZone: timezone, hour: 'numeric', minute: '2-digit' }).format(new Date(value))
}

export function monthShift(month: string, amount: number) {
  const [year, number] = month.split('-').map(Number)
  return new Date(Date.UTC(year, number - 1 + amount, 1)).toISOString().slice(0, 7)
}

export function monthRange(month: string) {
  const [year, number] = month.split('-').map(Number)
  return {
    starts_from: new Date(Date.UTC(year, number - 1, 0)).toISOString(),
    starts_before: new Date(Date.UTC(year, number, 2)).toISOString(),
  }
}

export function monthLabel(month: string) {
  return new Intl.DateTimeFormat('en-IN', { timeZone: 'UTC', month: 'long', year: 'numeric' }).format(new Date(`${month}-01T12:00:00Z`))
}

export function scopeFor(workspace: Workspace) {
  return { clinic_id: workspace.clinic?.id, doctor_id: workspace.role === 'doctor' ? workspace.doctorId : undefined }
}

export function initials(value: string) {
  return value.trim().split(/\s+/).slice(0, 2).map(word => word[0]?.toUpperCase()).join('') || 'MC'
}
