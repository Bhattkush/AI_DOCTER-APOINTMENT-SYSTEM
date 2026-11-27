import { useCallback, useEffect, useState } from 'react'
import { api, messageOf } from './api'

export type Load<T> = { status: 'loading' } | { status: 'ready'; data: T } | { status: 'error'; message: string }

export function useResource<T>(load: ((signal: AbortSignal) => Promise<T>) | null) {
  const [revision, setRevision] = useState(0)
  const [result, setResult] = useState<{ load: typeof load; revision: number; state: Load<T> } | null>(null)
  const retry = useCallback(() => setRevision(value => value + 1), [])

  useEffect(() => {
    if (!load) return
    const controller = new AbortController()
    void load(controller.signal).then(data => {
      if (!controller.signal.aborted) setResult({ load, revision, state: { status: 'ready', data } })
    }).catch(error => {
      if (!controller.signal.aborted) setResult({ load, revision, state: { status: 'error', message: messageOf(error) } })
    })
    return () => controller.abort()
  }, [load, revision])

  const state: Load<T> = result?.load === load && result.revision === revision ? result.state : { status: 'loading' }
  return { state, retry }
}

export function useEndpoint<T>(path: string | null) {
  const load = useCallback((signal: AbortSignal) => api<T>(path!, { signal }), [path])
  return useResource<T>(path === null ? null : load)
}
