import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import type { NiFiClient } from '../api/client'
import { NiFiError } from '../api/client'

export const ClientContext = createContext<NiFiClient | null>(null)
export function useClient(): NiFiClient {
  const c = useContext(ClientContext)
  if (!c) throw new Error('No NiFi client')
  return c
}

export const REFRESH_MS = 5000

/** Polls `fn` while the tab is visible. `deps` changing restarts it and clears stale data. */
export function usePolling<T>(fn: () => Promise<T>, deps: unknown[], interval = REFRESH_MS) {
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState<Error | null>(null)
  const [loading, setLoading] = useState(true)
  const fnRef = useRef(fn)
  fnRef.current = fn
  const gen = useRef(0)

  const refresh = useCallback(async () => {
    const my = gen.current
    try {
      const v = await fnRef.current()
      if (my !== gen.current) return
      setData(v)
      setError(null)
    } catch (e) {
      if (my !== gen.current) return
      setError(e as Error)
      if (e instanceof NiFiError && e.status === 401) window.dispatchEvent(new Event('nifi:unauthorized'))
    } finally {
      if (my === gen.current) setLoading(false)
    }
  }, [])

  useEffect(() => {
    gen.current++
    setData(null)
    setLoading(true)
    refresh()
    const t = setInterval(() => {
      if (document.visibilityState === 'visible') refresh()
    }, interval)
    return () => clearInterval(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)

  return { data, error, loading, refresh }
}

// ---------------------------------------------------------------- toasts

export type Toast = { id: number; kind: 'ok' | 'error' | 'info'; text: string }
type ToastApi = { push: (kind: Toast['kind'], text: string) => void }
export const ToastContext = createContext<ToastApi>({ push: () => {} })
export const useToast = () => useContext(ToastContext)

export function errorText(e: unknown): string {
  if (e instanceof NiFiError) {
    if (e.status === 409) return e.message
    if (e.status === 403) return 'You do not have permission for this action.'
    return `${e.status}: ${e.message}`
  }
  return (e as Error)?.message ?? String(e)
}
