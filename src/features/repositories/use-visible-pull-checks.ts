import { type Dispatch, type SetStateAction, useCallback, useEffect, useRef, useState } from 'react'

import type { RepositorySnapshot } from '@/lib/bindings'

import { workspaceClient } from '@/lib/workspace-client'

import { createVisiblePullCheckQueue, mergePullRequestChecks, samePullCheckVersion, type VisiblePullCheck } from './visible-pull-checks'

const checkDelayMs = 100
const maxConcurrentRepositories = 2

export function useVisiblePullChecks(setRepositories: Dispatch<SetStateAction<RepositorySnapshot[]>>) {
  const [queue] = useState(createVisiblePullCheckQueue)
  const [loadingPullChecks, setLoadingPullChecks] = useState<ReadonlyMap<string, VisiblePullCheck>>(() => new Map())
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const activeRepositories = useRef(new Set<string>())
  const visibleRows = useRef<readonly VisiblePullCheck[]>([])
  const detail = useRef<VisiblePullCheck | null>(null)
  const mounted = useRef(false)

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      if (timer.current !== null) {
        clearTimeout(timer.current)
        timer.current = null
      }
    }
  }, [])

  const publishLoadingPullChecks = useCallback(() => {
    const next = queue.loadingTargets()
    setLoadingPullChecks(current => current.size === next.size
      && [...next].every(([id, target]) => samePullCheckVersion(target, current.get(id)))
      ? current
      : next)
  }, [queue])

  const drainChecks = useCallback(function drain() {
    timer.current = null
    if (!mounted.current || document.visibilityState === 'hidden') {
      return
    }

    while (activeRepositories.current.size < maxConcurrentRepositories) {
      const targets = queue.take(repo => activeRepositories.current.has(repo))
      if (targets.length === 0) {
        break
      }

      const { repo, repositoryId } = targets[0]
      activeRepositories.current.add(repo)
      void workspaceClient.refreshPullChecks(repo, targets.map(target => target.number)).then(updates => {
        if (!mounted.current) {
          return
        }

        const byNumber = new Map(targets.map(target => [target.number, target]))
        for (const update of updates) {
          const target = byNumber.get(update.number)
          if (target) {
            queue.acknowledge(target, update)
          }
        }

        setRepositories(current => current.map(snapshot => snapshot.repository.id === repositoryId && snapshot.repository.fullName === repo
          ? mergePullRequestChecks(snapshot, updates)
          : snapshot))
      }).catch(() => {
        // Retain cached checks if a viewport request fails. Re-entry can try again.
      }).finally(() => {
        queue.finish(targets)
        activeRepositories.current.delete(repo)
        if (mounted.current) {
          publishLoadingPullChecks()
          if (timer.current === null) {
            timer.current = setTimeout(drain, checkDelayMs)
          }
        }
      })
    }
  }, [publishLoadingPullChecks, queue, setRepositories])

  const schedulePullCheckDrain = useCallback(() => {
    if (timer.current !== null) {
      clearTimeout(timer.current)
    }

    timer.current = setTimeout(drainChecks, checkDelayMs)
  }, [drainChecks])

  const updateTargets = useCallback(() => {
    const target = detail.current
    queue.replace(target ? [target, ...visibleRows.current.filter(row => row.id !== target.id)] : visibleRows.current)
    publishLoadingPullChecks()
    schedulePullCheckDrain()
  }, [publishLoadingPullChecks, queue, schedulePullCheckDrain])

  const requestVisiblePullChecks = useCallback((targets: readonly VisiblePullCheck[]) => {
    visibleRows.current = targets
    updateTargets()
  }, [updateTargets])

  const requestDetailPullChecks = useCallback((target: VisiblePullCheck | null) => {
    detail.current = target
    updateTargets()
  }, [updateTargets])

  useEffect(() => {
    document.addEventListener('visibilitychange', schedulePullCheckDrain)
    return () => document.removeEventListener('visibilitychange', schedulePullCheckDrain)
  }, [schedulePullCheckDrain])

  const invalidateVisiblePullChecks = useCallback((repositories: readonly string[]) => {
    queue.invalidate(repositories)
    publishLoadingPullChecks()
  }, [publishLoadingPullChecks, queue])

  return {
    invalidateVisiblePullChecks,
    loadingPullChecks,
    requestDetailPullChecks,
    requestVisiblePullChecks,
    schedulePullCheckDrain
  }
}
