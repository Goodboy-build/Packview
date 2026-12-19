import { useEffect, useRef, useState } from 'react'
import { isTauri } from '@tauri-apps/api/core'

import type { ClosingIssue } from '@/lib/bindings'

import { workspaceClient } from '@/lib/workspace-client'

interface ClosingIssuesState {
  key: string
  issues: ClosingIssue[] | null
  stale: boolean
}

interface ClosingIssuesRequest {
  key: string
  cached: Promise<ClosingIssue[] | null>
  fresh?: Promise<ClosingIssue[]>
}

export function usePullClosingIssues(repositoryId: number | undefined, fullName: string, number: number | null) {
  const [state, setState] = useState<ClosingIssuesState>()
  const request = useRef<ClosingIssuesRequest | null>(null)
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
        cached: workspaceClient.loadPullClosingIssues(fullName, number).catch(() => null)
      }
    }

    const active = request.current
    void active.cached.then(async issues => {
      if (!current) {
        return
      }

      const online = navigator.onLine
      setState({
        key,
        issues,
        stale: !online
      })

      if (!online) {
        return
      }

      try {
        active.fresh ??= workspaceClient.refreshPullClosingIssues(fullName, number)
        const fresh = await active.fresh
        if (current) {
          setState({
            key,
            issues: fresh,
            stale: false
          })
        }
      } catch {
        if (current) {
          setState({
            key,
            issues,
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
