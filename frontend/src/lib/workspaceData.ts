import { useCallback } from 'react'
import { allPages, api } from './api'
import { dayKey, monthRange, scopeFor } from './dates'
import type { Appointment, Doctor, Patient, Workspace } from './types'
import { useResource } from './useResource'

export function useMonthAppointments(month: string, workspace: Workspace, enabled = true) {
  const { clinic_id, doctor_id } = scopeFor(workspace)
  const { timezone } = workspace
  const load = useCallback(async (signal: AbortSignal) => {
    const rows = await allPages<Appointment>('/appointments', { clinic_id, doctor_id, ...monthRange(month), sort: 'earliest' }, signal)
    return rows.filter(row => dayKey(row.starts_at, timezone).startsWith(`${month}-`))
  }, [month, clinic_id, doctor_id, timezone])
  return useResource(enabled ? load : null)
}

export function usePatientNames(ids: string[], workspace: Workspace) {
  const key = [...new Set(ids)].sort().join(',')
  const { clinic_id, doctor_id } = scopeFor(workspace)
  const load = useCallback(async (signal: AbortSignal) => {
    const ids = key ? key.split(',') : []
    const chunks = Array.from({ length: Math.ceil(ids.length / 100) }, (_, index) => ids.slice(index * 100, (index + 1) * 100))
    const rows = await Promise.all(chunks.map(patient_ids => allPages<Patient>('/patients', { clinic_id, doctor_id, patient_ids }, signal)))
    return new Map(rows.flat().map(row => [row.id, row.display_name]))
  }, [key, clinic_id, doctor_id])
  return useResource(load)
}

export function useWorkspaceDoctors(workspace: Workspace) {
  const clinicId = workspace.clinic?.id
  const doctorId = workspace.role === 'doctor' ? workspace.doctorId : undefined
  const load = useCallback((signal: AbortSignal) => {
    if (doctorId) return api<Doctor>(`/doctors/${doctorId}`, { signal }).then(row => [row])
    return allPages<Doctor>('/doctors', { clinic_id: clinicId }, signal)
  }, [clinicId, doctorId])
  return useResource(load)
}
