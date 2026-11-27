import { ApiError } from '../lib/api'
import { Field } from './ui'

export interface StaffDetails {
  display_name: string
  contact_phone: string | null
  photo_url: string | null
  qualification: string | null
  experience_years: number | null
  department: string | null
  address: string | null
}

export function contactNumber(form: FormData, required: boolean) {
  const phone = String(form.get('contact_phone') ?? '').replace(/[\s()-]/g, '')
  if ((required || phone) && !/^\+?[0-9]{7,15}$/.test(phone)) throw new ApiError('Enter a valid mobile number, with a country code if needed.')
  return phone || null
}

export function readStaffDetails(form: FormData, requirePhone = false): StaffDetails {
  const value = (field: string) => String(form.get(field) ?? '').trim()
  const years = value('experience_years')
  return {
    display_name: value('display_name'), contact_phone: contactNumber(form, requirePhone),
    photo_url: value('photo_url') || null, qualification: value('qualification') || null,
    experience_years: years ? Number(years) : null, department: value('department') || null,
    address: value('address') || null,
  }
}

export function readPasswordPair(form: FormData) {
  const password = String(form.get('password') ?? '')
  const confirm_password = String(form.get('confirm_password') ?? '')
  if (password !== confirm_password) throw new ApiError('The passwords do not match.')
  if (Array.from(password).length < 8 || new TextEncoder().encode(password).length > 72
    || !/\p{Lu}/u.test(password) || !/\p{Ll}/u.test(password) || !/\p{Nd}/u.test(password)) {
    throw new ApiError('Use at least 8 characters and include uppercase, lowercase, and a number. Limit the password to 72 bytes.')
  }
  return { password, confirm_password }
}

export function PasswordFields({ label = 'Password' }: { label?: string }) {
  return <>
    <Field label={label} hint="Use at least 8 characters with uppercase, lowercase, and a number.">
      <input name="password" type="password" autoComplete="new-password" minLength={8} maxLength={72} required />
    </Field>
    <Field label="Confirm password"><input name="confirm_password" type="password" autoComplete="new-password" minLength={8} maxLength={72} required /></Field>
  </>
}

export function ContactField({ value, required }: { value?: string | null; required?: boolean }) {
  return <Field label="Mobile number"><input name="contact_phone" type="tel" maxLength={25} autoComplete="tel" defaultValue={value || ''} required={required} /></Field>
}

export function StaffDetailsFields({ details }: { details?: StaffDetails }) {
  return <>
    <Field label="Profile photo URL"><input name="photo_url" pattern="https://.+" type="url" maxLength={2048} defaultValue={details?.photo_url || ''} placeholder="https://" /></Field>
    <Field label="Qualification"><input name="qualification" maxLength={150} defaultValue={details?.qualification || ''} /></Field>
    <Field label="Experience (years)"><input name="experience_years" type="number" min={0} max={80} step={1} defaultValue={details?.experience_years ?? ''} /></Field>
    <Field label="Department"><input name="department" maxLength={150} defaultValue={details?.department || ''} /></Field>
    <Field label="Address"><textarea name="address" autoComplete="street-address" rows={3} maxLength={500} defaultValue={details?.address || ''} /></Field>
  </>
}
