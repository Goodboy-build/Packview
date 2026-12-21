import { useEffect, useRef, useState } from 'react'
import { isTauri } from '@tauri-apps/api/core'

import type { PullRequestDevelopment } from '@/lib/bindings'

import { workspaceClient } from '@/lib/workspace-client'

interface PullDevelopmentState {
  key: string
  development: PullRequestDevelopment | null
  stale: boolean
}

interface PullDevelopmentRequest {
  key: string
  cached: Promise<PullRequestDevelopment | null>
  fresh?: Promise<PullRequestDevelopment>
}

export function usePullDevelopment(repositoryId: number | undefined, fullName: string, number: number | null) {
  const [state, setState] = useState<PullDevelopmentState>()
  const request = useRef<PullDevelopmentRequest | null>(null)
  const key = number === null ? null : `${repositoryId ?? ''}:${fullName}:${number}`

  useEffect(() => {
    if (!isTauri() || key === null || number === null) {
      request.current = null
      return
    }

    let current = true
    if (request.current?.key !== key) {
      request.current = {
        key,
        cached: workspaceClient.loadPullDevelopment(fullName, number).catch(() => null)
      }
    }

    const active = request.current
    const refresh = async () => {
      if (!current || !navigator.onLine) {
        return
      }

      try {
        active.fresh ??= workspaceClient.refreshPullDevelopment(fullName, number).finally(() => {
          active.fresh = undefined
        })

        const development = await active.fresh
        if (current) {
          setState({
            key,
            development,
            stale: false
          })
        }
      } catch {
        if (current) {
          setState(previous => previous?.key === key
            ? {
              ...previous,
              stale: true
            }
            : previous)
        }
      }
    }

    const handleOnline = () => {
      if (active.fresh) {
        // A request from the previous connection can still fail after reconnecting.
        void active.fresh.catch(refresh)
      } else {
        void refresh()
      }
    }

    void active.cached.then(development => {
      if (!current) {
        return
      }

      setState({
        key,
        development,
        stale: !navigator.onLine
      })

      window.addEventListener('online', handleOnline)
      void refresh()
    })

    return () => {
      current = false
      window.removeEventListener('online', handleOnline)
    }
  }, [fullName, key, number])

  return state?.key === key ? state : undefined
}
