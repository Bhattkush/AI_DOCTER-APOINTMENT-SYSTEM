export type StaffRole = 'super_admin' | 'clinic_admin' | 'doctor' | 'staff'
export type Role = StaffRole | 'patient'

export interface Membership {
  clinic_id: string
  role: 'clinic_admin' | 'doctor' | 'staff'
  doctor_id: string | null
}

export interface Account {
  id: string
  email: string | null
  display_name: string | null
  roles: Role[]
  memberships: Membership[]
}

export interface Session { access_token: string; refresh_token: string }
export interface Page<T> { items: T[]; limit: number; offset: number; has_more: boolean }
export interface Row { id: string; created_at: string; updated_at: string }
export interface Clinic extends Row { name: string; slug: string; timezone: string; is_active: boolean }
export interface Doctor extends Row { clinic_id: string; specialization_id: string | null; display_name: string; is_active: boolean }
export interface Specialization extends Row { name: string }
export interface Patient extends Row { display_name: string }
export interface Schedule extends Row { clinic_id: string; doctor_id: string; starts_at: string; ends_at: string; is_open: boolean }

export type AppointmentStatus = 'confirmed' | 'completed' | 'cancelled' | 'no_show'
export interface Appointment extends Row {
  clinic_id: string
  doctor_id: string
  patient_id: string
  starts_at: string
  ends_at: string
  status: AppointmentStatus
}

export interface Prescription extends Row {
  clinic_id: string; doctor_id: string; patient_id: string; appointment_id: string; instructions: string
}

export interface MedicalRecord extends Row {
  clinic_id: string; doctor_id: string; patient_id: string; appointment_id: string; title: string; notes: string | null
  storage_object_path: string | null
}

export interface ClinicStaff {
  id: string; role: 'clinic_admin' | 'doctor' | 'staff'; is_active: boolean; display_name: string
  doctor_id: string | null; doctor_active: boolean
}

export type SubscriptionStatus = 'trialing' | 'active' | 'past_due' | 'cancelled' | 'expired'
export interface Subscription extends Row {
  clinic_id: string; plan_code: string; status: SubscriptionStatus; razorpay_subscription_id: string | null
  period_start: string; period_end: string
}

export interface BookingTotals { verified_paise: number; verified_count: number }

export interface Payment extends Row {
  clinic_id: string; patient_id: string; amount_paise: number; currency: string
  status: 'pending' | 'verified'; razorpay_order_id: string; verified_at: string | null
}

export interface Permission extends Row {
  clinic_id: string; patient_id: string; payment_id: string; granted_at: string; expires_at: string
}

export interface Notification extends Row { clinic_id: string; message: string; read_at: string | null }

export interface Workspace {
  role: StaffRole
  clinic: Clinic | null
  doctorId?: string
  timezone: string
}

export const roleLabels: Record<StaffRole, string> = {
  staff: 'Clinic Staff',
  super_admin: 'Super Admin', clinic_admin: 'Clinic Admin', doctor: 'Doctor',
}
