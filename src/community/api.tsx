import { useState, useEffect, useRef, useCallback } from 'preact/hooks'
import { RefreshCw } from 'lucide-preact'
import { request } from '../client/ui/account.js'

export function useCommunity<T>(path: string) {
  return useResource<T>('community/' + path)
}

export function useResource<T>(path: string) {
  const [data, set] = useState<T>()
  const [busy, work] = useState(false)
  const [error, report] = useState('')
  const lock = useRef(false)
  const generation = useRef(0)
  const run = useCallback(async <R,>(task: () => Promise<R>, success: (value: R) => void) => {
    if (lock.current) return
    const id = ++generation.current
    lock.current = true
    work(true)
    report('')
    try {
      const result = await task()
      if (generation.current === id) success(result)
    } catch (e) {
      if (generation.current === id) report(e instanceof Error ? e.message : 'Could not load the community.')
    } finally {
      if (generation.current === id) {
        lock.current = false
        work(false)
      }
    }
  }, [])
  const reload = useCallback(() => void run(() => request<T>(path), set), [path, run])
  useEffect(() => {
    reload()
    return () => {
      generation.current++
      lock.current = false
    }
  }, [reload])
  const refresh = (
    <button
      class="refresh"
      type="button"
      onClick={reload}
      disabled={busy}
      aria-label="Refresh"
      title="Refresh"
    >
      <RefreshCw />
    </button>
  )
  const state = error ? (
    <p role="alert" class="error-text">
      {error}
    </p>
  ) : !data ? (
    <p role="status">Loading…</p>
  ) : null
  return { run, data, set, busy, state, refresh }
}
