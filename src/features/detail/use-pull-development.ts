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
    void active.cached.then(async development => {
      if (!current) {
        return
      }

      const online = navigator.onLine
      setState({
        key,
        development,
        stale: !online
      })

      if (!online) {
        return
      }

      try {
        active.fresh ??= workspaceClient.refreshPullDevelopment(fullName, number)
        const fresh = await active.fresh
        if (current) {
          setState({
            key,
            development: fresh,
            stale: false
          })
        }
      } catch {
        if (current) {
          setState({
            key,
            development,
            stale: true
          })
        }
      }
    })

    return () => {
      current = false
    }
  }, [fullName, key, number])

  return state?.key === key ? state : undefined
}
