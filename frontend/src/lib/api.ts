import type { Page, Session } from './types'

const apiUrl = (import.meta.env.VITE_API_URL?.trim() || 'http://127.0.0.1:8000').replace(/\/$/, '')
const storageKey = 'mediconnect.portal.session'
type Params = Record<string, string | number | boolean | string[] | undefined | null>

export class ApiError extends Error {
  constructor(message: string, readonly status = 0, readonly code = 'network_error') { super(message) }
}

export function messageOf(error: unknown) {
  return error instanceof ApiError ? error.message : 'The request could not be completed. Please try again.'
}

function loadSession(): Session | null {
  try {
    const value = JSON.parse(sessionStorage.getItem(storageKey) || 'null')
    if (typeof value?.access_token === 'string' && typeof value?.refresh_token === 'string') return value
  } catch { /* Storage may be unavailable in private browser contexts. */ }
  return null
}

let session = loadSession()
let sessionVersion = 0
let pendingRefresh: Promise<boolean> | null = null
const listeners = new Set<() => void>()

export const signedIn = () => session !== null
export function subscribeSession(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

function saveSession(next: Session | null) {
  session = next
  try {
    if (next) sessionStorage.setItem(storageKey, JSON.stringify(next))
    else sessionStorage.removeItem(storageKey)
  } catch { /* The current tab can still use the in-memory session. */ }
  listeners.forEach(listener => listener())
}

export function pathFor(path: string, params: Params = {}) {
  const query = new URLSearchParams()
  Object.entries(params).forEach(([key, value]) => {
    if (Array.isArray(value)) value.forEach(entry => query.append(key, entry))
    else if (value !== undefined && value !== null && value !== '') query.set(key, String(value))
  })
  return query.size ? `${path}?${query}` : path
}

async function send(path: string, options: RequestInit, token?: string) {
  const headers = new Headers(options.headers)
  headers.set('Accept', 'application/json')
  if (options.body) headers.set('Content-Type', 'application/json')
  if (token) headers.set('Authorization', `Bearer ${token}`)
  try {
    return await fetch(`${apiUrl}/api/v1${path}`, { ...options, headers, cache: 'no-store' })
  } catch (error) {
    if (options.signal?.aborted) throw error
    throw new ApiError('Unable to reach MediConnect AI. Check your connection and try again.')
  }
}

async function decode<T>(response: Response): Promise<T> {
  const value = response.status === 204 ? null : await response.json().catch(() => null)
  if (!response.ok) {
    const detail = value?.error
    throw new ApiError(
      typeof detail?.message === 'string' ? detail.message : 'The server could not complete your request.',
      response.status, typeof detail?.code === 'string' ? detail.code : 'request_failed',
    )
  }
  if (value === null && response.status !== 204) throw new ApiError('The server returned an unreadable response.', 502)
  return value as T
}

function refreshSession() {
  if (!session) return Promise.resolve(false)
  if (pendingRefresh) return pendingRefresh
  const version = sessionVersion
  const task = send('/auth/refresh', { method: 'POST', body: JSON.stringify({ refresh_token: session.refresh_token }) })
    .then(decode<Session>)
    .then(next => {
      if (version !== sessionVersion) return false
      saveSession(next)
      return true
    })
    .catch(error => {
      if (!(error instanceof ApiError) || error.status !== 401) throw error
      if (version === sessionVersion) saveSession(null)
      return false
    })
    .finally(() => { if (pendingRefresh === task) pendingRefresh = null })
  pendingRefresh = task
  return task
}

export async function api<T>(path: string, options: RequestInit = {}): Promise<T> {
  const original = session?.access_token
  const version = sessionVersion
  let response = await send(path, options, original)
  if (response.status === 401 && original && version === sessionVersion && session) {
    const refreshed = session.access_token !== original || await refreshSession()
    if (refreshed && version === sessionVersion && session) response = await send(path, options, session.access_token)
  }
  return decode<T>(response)
}

export async function signIn(email: string, password: string) {
  const next = await decode<Session>(await send('/auth/login', { method: 'POST', body: JSON.stringify({ email, password }) }))
  sessionVersion++
  pendingRefresh = null
  saveSession(next)
}

export async function signOut() {
  const token = session?.access_token
  sessionVersion++
  pendingRefresh = null
  saveSession(null)
  if (token) await send('/auth/logout', { method: 'POST' }, token).catch(() => null)
}

export function write<T>(path: string, method: 'POST' | 'PATCH' | 'PUT' | 'DELETE', data?: object) {
  return api<T>(path, { method, body: data ? JSON.stringify(data) : undefined })
}

export async function allPages<T>(path: string, params: Params = {}, signal?: AbortSignal): Promise<T[]> {
  const results: T[] = []
  while (true) {
    const page = await api<Page<T>>(pathFor(path, { ...params, limit: 100, offset: results.length }), { signal })
    results.push(...page.items)
    if (!page.has_more || page.items.length === 0) return results
  }
}
