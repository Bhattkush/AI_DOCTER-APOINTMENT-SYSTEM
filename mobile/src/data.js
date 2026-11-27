import { useCallback, useEffect, useRef, useState } from 'react'
import { api, messageOf, query } from './api'

export function useData(path) {
  const [nonce, setNonce] = useState(0)
  const [snapshot, setSnapshot] = useState(null)
  useEffect(() => {
    if (!path) return
    const control = new AbortController()
    api(path, { signal: control.signal }).then(
      value => { if (!control.signal.aborted) setSnapshot({ path, nonce, status: 'ready', value }) },
      error => { if (!control.signal.aborted) setSnapshot({ path, nonce, status: 'error', error: messageOf(error), statusCode: error.status }) },
    )
    return () => control.abort()
  }, [path, nonce])
  const reload = useCallback(() => setNonce(value => value + 1), [])
  return { ...(snapshot?.path === path && snapshot?.nonce === nonce ? snapshot : { status: path ? 'loading' : 'idle' }), reload }
}

export function usePage(path, filters, offset, limit = 15) {
  return useData(path ? query(path, { ...filters, offset, limit }) : null)
}

export function dateTime(value, zone, options = {}) {
  const fields = { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', ...options }
  const date = new Date(value)
  if (!Number.isFinite(+date)) return 'Date unavailable'
  try { return new Intl.DateTimeFormat('en-IN', { ...fields, ...(zone && { timeZone: zone }) }).format(date) }
  catch { return new Intl.DateTimeFormat('en-IN', fields).format(date) }
}

export function useAction() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const running = useRef(false)
  const run = useCallback(async work => {
    if (running.current) return
    running.current = true
    setBusy(true)
    setError('')
    try { return await work() }
    catch (cause) { setError(messageOf(cause)); return null }
    finally { running.current = false; setBusy(false) }
  }, [])
  return { busy, error, setError, run }
}
