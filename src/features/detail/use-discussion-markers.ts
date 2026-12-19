import { useEffect, useState } from 'react'
import { isTauri } from '@tauri-apps/api/core'

import type { DiscussionMarker } from '@/lib/bindings'

import { workspaceClient } from '@/lib/workspace-client'

const pendingLoads = new Map<string, Promise<DiscussionMarker[] | null>>()
const pendingRefreshes = new Map<string, Promise<DiscussionMarker[]>>()

function requestMarkers<T>(pending: Map<string, Promise<T>>, key: string, request: () => Promise<T>) {
  const existing = pending.get(key)
  if (existing) {
    return existing
  }

  const active = request().finally(() => pending.delete(key))
  pending.set(key, active)
  return active
}

export function useDiscussionMarkers(repositoryId: number | undefined, fullName: string, number: number | null, pull: boolean) {
  const [state, setState] = useState<{ key: string, markers: DiscussionMarker[] | null }>()
  const key = isTauri() && repositoryId !== undefined && number !== null ? `${repositoryId}:${fullName}:${number}:${pull}` : null

  useEffect(() => {
    if (key === null || number === null) {
      return
    }

    let current = true
    async function refresh() {
      if (!current || !navigator.onLine || key === null || number === null) {
        return
      }

      const fresh = await requestMarkers(pendingRefreshes, key, () => workspaceClient.refreshDiscussionMarkers(fullName, number, pull))
        .catch(() => null)

      if (current && fresh !== null) {
        setState({
          key,
          markers: fresh
        })
      }
    }

    const handleOnline = () => {
      void refresh()
    }

    async function load(key: string, number: number) {
      const cached = await requestMarkers(pendingLoads, key, () => workspaceClient.loadDiscussionMarkers(fullName, number, pull))
        .catch(() => null)

      if (!current) {
        return
      }

      setState({
        key,
        markers: cached
      })

      window.addEventListener('online', handleOnline)
      void refresh()
    }

    void load(key, number)

    return () => {
      current = false
      window.removeEventListener('online', handleOnline)
    }
  }, [fullName, key, number, pull])

  return {
    markers: state?.key === key ? state.markers ?? undefined : undefined,
    loadingCache: key !== null && state?.key !== key
  }
}
