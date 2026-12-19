import { useEffect, useState, useSyncExternalStore } from 'react'
import { isTauri } from '@tauri-apps/api/core'

import type { VisibleIssueMetadata } from './visible-issue-metadata'
import type { IssueLinkPatch, LinkedPullRequest, RepositorySnapshot } from '@/lib/bindings'

import { workspaceClient } from '@/lib/workspace-client'

const batchSize = 40
const freshnessMs = 5 * 60_000
type Loader = (fullName: string, numbers: number[]) => Promise<IssueLinkPatch[]>

export function createVisibleIssueLinks(
  load: Loader,
  refresh: Loader,
  online: () => boolean,
  now = Date.now
) {
  const listeners = new Set<() => void>()
  const entries = new Map<string, { repositoryId: number, patch: IssueLinkPatch }>()
  const attempted = new Map<string, { repositoryId: number, time: number }>()
  let published: ReadonlyMap<string, readonly LinkedPullRequest[]> = new Map()
  let tracked = new Map<number, string>()
  let visible: readonly VisibleIssueMetadata[] = []
  const refreshQueue = new Map<string, VisibleIssueMetadata>()
  let reading = 0
  let refreshing = false

  const identity = (target: VisibleIssueMetadata) => tracked.get(target.repositoryId) === target.repo
  const recentlyAttempted = (target: VisibleIssueMetadata) => {
    const attempt = attempted.get(target.id)
    return attempt?.repositoryId === target.repositoryId && now() - attempt.time < freshnessMs
  }

  const inView = (target: VisibleIssueMetadata) => visible.some(item =>
    item.id === target.id && item.repositoryId === target.repositoryId)

  function publish() {
    published = new Map(Array.from(entries).flatMap(([id, entry]) => {
      const links = entry.patch.linkedPullRequests
      return links === null ? [] : [[id, links] as const]
    }))

    for (const listener of listeners) {
      listener()
    }
  }

  function apply(targets: readonly VisibleIssueMetadata[], patches: readonly IssueLinkPatch[]) {
    const byNumber = new Map(patches.map(patch => [patch.number, patch]))
    let changed = false
    for (const target of targets) {
      const patch = byNumber.get(target.number)
      if (patch && identity(target)) {
        const previous = entries.get(target.id)
        if (previous?.repositoryId === target.repositoryId
          && ((previous.patch.linkedPullRequests !== null && patch.linkedPullRequests === null)
            || (previous.patch.checkedAt && (!patch.checkedAt
              || Date.parse(previous.patch.checkedAt) > Date.parse(patch.checkedAt))))) {
          continue
        }

        entries.set(target.id, {
          repositoryId: target.repositoryId,
          patch
        })

        changed = true
      }
    }

    if (changed) {
      publish()
    }
  }

  async function drainRefresh() {
    if (refreshing) {
      return
    }

    refreshing = true
    try {
      while (refreshQueue.size) {
        const first = refreshQueue.values().next().value
        if (!first) {
          break
        }

        const batch = [...refreshQueue.values()].filter(target => target.repo === first.repo).slice(0, batchSize)
        for (const target of batch) {
          refreshQueue.delete(target.id)
          if (identity(target) && !inView(target)) {
            attempted.delete(target.id)
          }
        }

        const current = batch.filter(target => {
          const patch = entries.get(target.id)?.patch
          const checkedAt = patch?.checkedAt ? Date.parse(patch.checkedAt) : NaN
          return identity(target) && inView(target)
            && (patch?.unavailable || !Number.isFinite(checkedAt) || now() - checkedAt >= freshnessMs)
        })

        if (current.length && online()) {
          try {
            apply(current, await refresh(first.repo, current.map(target => target.number)))
          } catch {
            // Previously cached links remain available offline.
          }
        }
      }
    } finally {
      refreshing = false
    }
  }

  function drainReads() {
    let next = visible.find(target => identity(target) && !recentlyAttempted(target))
    while (reading < 4 && next) {
      const repo = next.repo
      const batch = visible.filter(target => target.repo === repo && identity(target) && !recentlyAttempted(target))
        .slice(0, batchSize)

      for (const target of batch) {
        attempted.set(target.id, {
          repositoryId: target.repositoryId,
          time: now()
        })
      }

      reading++
      void Promise.resolve().then(() => load(repo, batch.map(target => target.number))).then(patches => {
        apply(batch, patches)
      }).catch(() => undefined).finally(() => {
        for (const target of batch) {
          if (identity(target) && inView(target)) {
            refreshQueue.set(target.id, target)
          } else if (identity(target) && !entries.has(target.id)) {
            attempted.delete(target.id)
          }
        }

        reading--
        drainReads()
        void drainRefresh()
      })

      next = visible.find(target => identity(target) && !recentlyAttempted(target))
    }
  }

  return {
    snapshot: () => published,
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    retainRepositories(repositories: readonly RepositorySnapshot[]) {
      tracked = new Map(repositories.map(({ repository }) => [repository.id, repository.fullName]))
      let changed = false
      for (const [id, entry] of entries) {
        if (!tracked.has(entry.repositoryId)) {
          entries.delete(id)
          changed = true
        }
      }

      for (const [id, attempt] of attempted) {
        if (!tracked.has(attempt.repositoryId)) {
          attempted.delete(id)
        }
      }

      if (changed) {
        publish()
      }

      drainReads()
    },
    setVisible(targets: readonly VisibleIssueMetadata[]) {
      visible = targets
      drainReads()
    },
    publishDetails(target: VisibleIssueMetadata, patch: IssueLinkPatch) {
      apply([target], [patch])
    },
    recheck: drainReads,
    refresh() {
      if (online()) {
        for (const target of visible) {
          attempted.delete(target.id)
        }

        drainReads()
      }
    }
  }
}

export function useVisibleIssueLinks(repositories: readonly RepositorySnapshot[]) {
  const [store] = useState(() => createVisibleIssueLinks(
    workspaceClient.loadIssueLinks,
    workspaceClient.refreshIssueLinks,
    () => navigator.onLine && document.visibilityState !== 'hidden'
  ))

  const issueLinks = useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot)

  useEffect(() => {
    if (isTauri()) {
      store.retainRepositories(repositories)
    }
  }, [repositories, store])

  useEffect(() => {
    if (!isTauri()) {
      return
    }

    function recheck() {
      if (navigator.onLine && document.visibilityState !== 'hidden') {
        store.recheck()
      }
    }

    const timer = window.setInterval(recheck, freshnessMs)
    window.addEventListener('online', store.refresh)
    document.addEventListener('visibilitychange', recheck)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('online', store.refresh)
      document.removeEventListener('visibilitychange', recheck)
    }
  }, [store])

  return {
    issueLinks,
    requestVisibleIssueMetadata: store.setVisible,
    publishIssueDetails: store.publishDetails
  }
}
