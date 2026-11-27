import { Platform } from 'react-native'
import * as SecureStore from 'expo-secure-store'
import { fetch as expoFetch } from 'expo/fetch'

const fallback = Platform.OS === 'android' ? 'http://10.0.2.2:8000' : 'http://127.0.0.1:8000'
const origin = (process.env.EXPO_PUBLIC_API_URL?.trim() || (__DEV__ ? fallback : '')).replace(/\/$/, '')
const refreshKey = 'mediconnect.patient.refresh'
const storageOptions = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY }
let session = null
let refreshTask = null
let revision = 0
let storageQueue = Promise.resolve()
const listeners = new Set()

export class ApiError extends Error {
  constructor(message, status = 0, code = 'network_error') {
    super(message)
    this.status = status
    this.code = code
  }
}

export const subscribeSession = listener => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
export const signedIn = () => !!session
const notify = () => listeners.forEach(call => call())
export const messageOf = error => error instanceof ApiError ? error.message : 'We couldn’t complete that action. Please try again.'

export function query(path, values = {}) {
  const suffix = Object.entries(values)
    .filter(([, value]) => value !== undefined && value !== null && value !== '')
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`).join('&')
  return suffix ? `${path}?${suffix}` : path
}

async function send(path, { method = 'GET', data, upload, signal } = {}, token) {
  if (!origin || (!__DEV__ && !origin.startsWith('https://'))) {
    throw new ApiError('Set the app’s API URL to your HTTPS FastAPI server.')
  }
  const headers = { Accept: 'application/json' }
  if (token) headers.Authorization = `Bearer ${token}`
  if (data !== undefined) headers['Content-Type'] = 'application/json'
  if (upload) headers['Content-Type'] = 'audio/mp4'
  const controller = new AbortController()
  const abort = () => controller.abort()
  signal?.addEventListener('abort', abort)
  if (signal?.aborted) abort()
  const deadline = setTimeout(abort, upload ? 45000 : 20000)
  let response
  try {
    response = await (upload ? expoFetch : fetch)(`${origin}/api/v1${path}`, {
      method, headers, body: upload ?? (data === undefined ? undefined : JSON.stringify(data)), signal: controller.signal,
    })
  } catch {
    throw new ApiError('Couldn’t reach MediConnect AI. Check your connection and try again.')
  } finally {
    clearTimeout(deadline)
    signal?.removeEventListener('abort', abort)
  }
  if (response.status === 204) return null
  const payload = await response.json().catch(() => null)
  if (!response.ok) throw new ApiError(payload?.error?.message || 'The server couldn’t complete the request.',
    response.status, payload?.error?.code)
  if (!payload) throw new ApiError('The server returned an unreadable response.', 502)
  return payload
}

async function save(next, expected) {
  if (revision !== expected) return false
  await queueStorage(() => revision === expected && SecureStore.setItemAsync(refreshKey, next.refresh_token, storageOptions))
  if (revision !== expected) return false
  session = next
  notify()
  return true
}

function queueStorage(work) {
  const operation = storageQueue.then(work)
  storageQueue = operation.catch(() => null)
  return operation
}

function refresh(token = session?.refresh_token) {
  if (!token) return Promise.resolve(false)
  if (refreshTask) return refreshTask
  const stamp = revision
  const operation = send('/auth/refresh', { method: 'POST', data: { refresh_token: token } })
    .then(next => save(next, stamp))
    .catch(async error => {
      if (error.status !== 401) throw error
      if (stamp === revision) {
        session = null
        await queueStorage(() => stamp === revision && SecureStore.deleteItemAsync(refreshKey, storageOptions))
        notify()
      }
      return false
    })
    .finally(() => { if (refreshTask === operation) refreshTask = null })
  refreshTask = operation
  return operation
}

export async function restoreSession() {
  const token = await SecureStore.getItemAsync(refreshKey, storageOptions)
  if (token) await refresh(token)
}

export async function api(path, options = {}) {
  const token = session?.access_token
  const stamp = revision
  try {
    return await send(path, options, token)
  } catch (error) {
    if (error.status !== 401 || !token || revision !== stamp || options.signal?.aborted) throw error
    if ((session && session.access_token !== token) || await refresh()) {
      if (revision === stamp) return send(path, options, session?.access_token)
    }
    throw error
  }
}

export const register = (email, password) => send('/auth/register', { method: 'POST', data: { email, password } })

export async function signIn(email, password) {
  const stamp = ++revision
  refreshTask = null
  const next = await send('/auth/login', { method: 'POST', data: { email, password } })
  await save(next, stamp)
}

export async function signOut() {
  const token = session?.access_token
  revision++
  refreshTask = null
  session = null
  notify()
  try { await queueStorage(() => SecureStore.deleteItemAsync(refreshKey, storageOptions)) }
  finally { if (token) await send('/auth/logout', { method: 'POST' }, token).catch(() => null) }
}

export const getSecure = key => SecureStore.getItemAsync(key, storageOptions)
export const putSecure = (key, value) => value === null
  ? SecureStore.deleteItemAsync(key, storageOptions) : SecureStore.setItemAsync(key, value, storageOptions)
