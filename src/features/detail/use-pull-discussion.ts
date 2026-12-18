import { useEffect, useState, useSyncExternalStore } from 'react'

import type { PullDiscussion, PullReviewEntry, RepositorySnapshot } from '@/lib/bindings'

import { workspaceClient } from '@/lib/workspace-client'

interface DiscussionState {
  reviews: readonly PullReviewEntry[]
  status: 'loading' | 'ready' | 'partial' | 'unavailable'
}

type DiscussionLoader = (fullName: string, number: number) => Promise<PullDiscussion>
const discussionKey = (fullName: string, number: number) => `${fullName.toLowerCase()}#${number}`

export function createPullDiscussionStore(
  load: DiscussionLoader,
  loadCache: (fullName: string, number: number) => Promise<PullReviewEntry[]>
) {
  const listeners = new Set<() => void>()
  const pending = new Map<string, symbol>()
  let discussions: ReadonlyMap<string, DiscussionState> = new Map()

  function publish(next: ReadonlyMap<string, DiscussionState>) {
    discussions = next
    for (const listener of listeners) {
      listener()
    }
  }

  return {
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    snapshot: () => discussions,
    retainRepositories(fullNames: readonly string[]) {
      const retained = new Set(fullNames.map(name => name.toLowerCase()))
      const next = new Map(discussions)
      for (const key of discussions.keys()) {
        if (!retained.has(key.slice(0, key.lastIndexOf('#')))) {
          pending.delete(key)
          next.delete(key)
        }
      }

      if (next.size !== discussions.size) {
        publish(next)
      }
    },
    refresh(fullName: string, number: number) {
      const key = discussionKey(fullName, number)
      if (pending.has(key)) {
        return
      }

      const request = Symbol(key)
      pending.set(key, request)
      const reviews = discussions.get(key)?.reviews ?? []
      function update(state: DiscussionState) {
        if (pending.get(key) === request) {
          publish(new Map(discussions).set(key, state))
        }
      }

      update({
        reviews,
        status: 'loading'
      })

      const cached = Promise.resolve().then(() => loadCache(fullName, number)).catch(() => reviews)
        .then(entries => {
          const cachedReviews = reviews.length ? reviews : entries
          update({
            reviews: cachedReviews,
            status: 'loading'
          })

          return cachedReviews
        })

      const refreshed = Promise.resolve().then(() => load(fullName, number))
      return Promise.allSettled([cached, refreshed]).then(([read, result]) => {
        if (result.status === 'fulfilled') {
          update({
            reviews: result.value.reviews,
            status: result.value.errors.length ? 'partial' : 'ready'
          })
        } else {
          update({
            reviews: read.status === 'fulfilled' ? read.value : reviews,
            status: 'unavailable'
          })
        }

        if (pending.get(key) === request) {
          pending.delete(key)
        }
      })
    }
  }
}

export function usePullDiscussion(
  fullName: string | null, number: number | null, repositories: readonly RepositorySnapshot[], load: DiscussionLoader
) {
  const [store] = useState(() => createPullDiscussionStore(load, workspaceClient.loadPullReviews))
  const discussions = useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot)

  useEffect(() => {
    store.retainRepositories(repositories.map(snapshot => snapshot.repository.fullName))
  }, [store, repositories])

  useEffect(() => {
    if (fullName !== null && number !== null) {
      void store.refresh(fullName, number)
    }
  }, [store, fullName, number])

  if (fullName !== null && number !== null) {
    return discussions.get(discussionKey(fullName, number))
  }
}
