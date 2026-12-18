import { useCallback, useEffect, useRef, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'

import type { RateLimits } from '@/lib/bindings'

const refreshInterval = 120_000
const retryInterval = 60_000

export function useRateLimits() {
  const [limits, setLimits] = useState<RateLimits | null>(null)
  const [loading, setLoading] = useState(false)
  const [unavailable, setUnavailable] = useState(false)
  const [now, setNow] = useState(Date.now)
  const [online, setOnline] = useState(() => navigator.onLine)

  const lastAttempt = useRef(-Infinity)
  const inFlight = useRef(false)
  const refresh = useCallback(async (force = false) => {
    const started = Date.now()
    if (inFlight.current || !navigator.onLine || document.hidden
      || (!force && started - lastAttempt.current < retryInterval)) {
      return
    }

    inFlight.current = true
    lastAttempt.current = started
    setLoading(true)
    try {
      setLimits(await invoke<RateLimits>('get_rate_limits'))
      setUnavailable(false)
    } catch {
      setUnavailable(true)
    } finally {
      inFlight.current = false
      setNow(Date.now())
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    const onActive = () => {
      setNow(Date.now())
      void refresh()
    }

    const onConnectionChange = () => {
      setOnline(navigator.onLine)
      setNow(Date.now())
      if (navigator.onLine) {
        void refresh(true)
      }
    }

    const initialRequest = window.setTimeout(onActive, 0)
    const interval = window.setInterval(onActive, refreshInterval)
    window.addEventListener('focus', onActive)
    window.addEventListener('online', onConnectionChange)
    window.addEventListener('offline', onConnectionChange)
    document.addEventListener('visibilitychange', onActive)
    return () => {
      window.clearTimeout(initialRequest)
      window.clearInterval(interval)
      window.removeEventListener('focus', onActive)
      window.removeEventListener('online', onConnectionChange)
      window.removeEventListener('offline', onConnectionChange)
      document.removeEventListener('visibilitychange', onActive)
    }
  }, [refresh])

  useEffect(() => {
    if (!limits) {
      return
    }

    const nextReset = [limits.rest.reset, limits.graphql.reset].map(reset => reset * 1000)
      .filter(reset => reset > now).sort((a, b) => a - b)[0]

    if (nextReset === undefined) {
      return
    }

    const timeout = window.setTimeout(() => {
      setNow(Date.now())
      void refresh(true)
    }, Math.max(0, nextReset - Date.now()))

    return () => window.clearTimeout(timeout)
  }, [limits, now, refresh])

  return {
    limits,
    loading,
    unavailable,
    online,
    now,
    refresh
  }
}
