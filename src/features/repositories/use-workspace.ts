import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { isTauri } from '@tauri-apps/api/core'

import type { PreferenceChange, RepositorySnapshot, WorkspacePreferences } from '@/lib/bindings'

import { errorMessage, probeMissingCli, workspaceClient } from '@/lib/workspace-client'
import { changePreference, defaultWorkspacePreferences } from '@/lib/workspace-preferences'

import { migrateLegacyDetailWidth } from './detail-split-migration'
import { cachedGithubIdentity, createGithubIdentityRefresh } from './github-identity'
import { type RefreshAttempt, repositoryRefreshAt } from './periodic-refresh'
import { reconcilePullDiscussionComments } from './pull-discussion-comments'
import { repositoryAddress } from './repository-address'
import { mergeRepositoryDelta } from './repository-delta'
import { nextRepositoryRefreshWave, type RefreshRequest } from './repository-refresh'
import { activityRepositoriesForView } from './repository-scope'
import { useParticipantBackfill } from './use-participant-backfill'
import { createVisiblePullCheckQueue, mergePullRequestChecks, samePullCheckVersion, type VisiblePullCheck } from './visible-pull-checks'

interface PreferencesState {
  saved: WorkspacePreferences
  pending: readonly PreferenceChange[]
}

export function useWorkspace(activeView: string | null) {
  const viewedRepository = activeView?.includes('/') ? activeView : null
  const [repositories, setRepositories] = useState<RepositorySnapshot[]>([])
  const currentRepositories = useRef(repositories)
  const repositoryGenerations = useRef(new Map<string, number>())

  useLayoutEffect(() => {
    currentRepositories.current = repositories
  }, [repositories])

  const [cliVersion, setCliVersion] = useState<string | null>(null)
  const [preferencesState, setPreferencesState] = useState<PreferencesState>({
    saved: defaultWorkspacePreferences,
    pending: []
  })

  const preferenceQueue = useRef(Promise.resolve())
  const preferences = useMemo(
    () => preferencesState.pending.reduce(changePreference, preferencesState.saved),
    [preferencesState]
  )

  const [githubIdentity, setGithubIdentity] = useState(() => cachedGithubIdentity(null))
  const [refreshIdentity] = useState(() => createGithubIdentityRefresh(workspaceClient.refreshGithubLogin, setGithubIdentity))
  const refreshGithubLogin = useCallback(() => {
    if (isTauri()) {
      void refreshIdentity()
    }
  }, [refreshIdentity])

  const participantPriority = useMemo(() => new Set(
    activityRepositoriesForView(repositories, activeView, preferences.excludedRepositories)
      .map(snapshot => snapshot.repository.fullName)
  ), [activeView, preferences.excludedRepositories, repositories])

  const participantStatus = useParticipantBackfill(repositories, participantPriority, githubIdentity, setRepositories)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [syncing, setSyncing] = useState<ReadonlySet<string>>(() => new Set())
  const [queued, setQueued] = useState<ReadonlySet<string>>(() => new Set())
  const [error, setError] = useState<string | null>(null)
  const [syncErrors, setSyncErrors] = useState<Record<string, string>>({})
  const operation = useRef(false)
  const repoOperations = useRef(new Set<string>())
  const pendingSyncs = useRef(new Map<string, RefreshRequest>())
  const syncedRepositories = useRef(new Set<string>())
  const activeSyncs = useRef(new Set<string>())
  const lastSyncAttempts = useRef(new Map<string, RefreshAttempt>())
  const selectedSyncPriority = useRef(viewedRepository)
  const automaticRefresh = useRef<{ deadline: number, timer: ReturnType<typeof setTimeout> } | null>(null)

  useEffect(() => {
    selectedSyncPriority.current = viewedRepository
  }, [viewedRepository])

  useEffect(() => {
    syncedRepositories.current = new Set(repositories.flatMap(snapshot => [
      snapshot.issuesStatus, snapshot.pullRequestsStatus, snapshot.releasesStatus,
      snapshot.alertsStatus, snapshot.commentsStatus
    ].some(status => status.lastSyncedAt)
      ? [snapshot.repository.fullName]
      : []))
  }, [repositories])

  const [checkQueue] = useState(createVisiblePullCheckQueue)
  const [loadingPullChecks, setLoadingPullChecks] = useState<ReadonlyMap<string, VisiblePullCheck>>(() => new Map())
  const checkTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const requestingChecks = useRef(new Set<string>())
  const checksMounted = useRef(false)

  useEffect(() => {
    checksMounted.current = true
    return () => {
      checksMounted.current = false
      if (checkTimer.current !== null) {
        clearTimeout(checkTimer.current)
        checkTimer.current = null
      }
    }
  }, [])

  const publishLoadingPullChecks = useCallback(() => {
    const next = checkQueue.loadingTargets()
    setLoadingPullChecks(current => current.size === next.size
      && [...next].every(([id, target]) => samePullCheckVersion(target, current.get(id)))
      ? current
      : next)
  }, [checkQueue])

  const drainChecks = useCallback(function drain() {
    checkTimer.current = null
    if (!checksMounted.current || document.visibilityState === 'hidden') {
      return
    }

    while (requestingChecks.current.size < 2) {
      const targets = checkQueue.take(repo => requestingChecks.current.has(repo))
      if (targets.length === 0) {
        break
      }

      const { repo, repositoryId } = targets[0]
      requestingChecks.current.add(repo)
      void workspaceClient.refreshPullChecks(repo, targets.map(target => target.number)).then(updates => {
        if (!checksMounted.current) {
          return
        }

        const byNumber = new Map(targets.map(target => [target.number, target]))
        for (const update of updates) {
          const target = byNumber.get(update.number)
          if (target) {
            checkQueue.acknowledge(target, update)
          }
        }

        setRepositories(current => current.map(snapshot => snapshot.repository.id === repositoryId && snapshot.repository.fullName === repo
          ? mergePullRequestChecks(snapshot, updates)
          : snapshot))
      }).catch(() => {
        // Retain cached checks if a viewport request fails. Re-entry can try again.
      }).finally(() => {
        checkQueue.finish(targets)
        requestingChecks.current.delete(repo)
        if (checksMounted.current) {
          publishLoadingPullChecks()
          if (checkTimer.current === null) {
            checkTimer.current = setTimeout(drain, 100)
          }
        }
      })
    }
  }, [checkQueue, publishLoadingPullChecks])

  const scheduleChecks = useCallback(() => {
    if (checkTimer.current !== null) {
      clearTimeout(checkTimer.current)
    }

    checkTimer.current = setTimeout(drainChecks, 100)
  }, [drainChecks])

  const requestVisiblePullChecks = useCallback((targets: readonly VisiblePullCheck[]) => {
    checkQueue.replace(targets)
    publishLoadingPullChecks()
    scheduleChecks()
  }, [checkQueue, publishLoadingPullChecks, scheduleChecks])

  const run = useCallback(async (action: () => Promise<void>, reportError = true) => {
    if (operation.current) {
      return
    }

    operation.current = true
    setBusy(true)
    if (reportError) {
      setError(null)
    }

    try {
      await action()
    } catch (error) {
      const message = errorMessage(error)
      if (reportError) {
        setError(message)
      }

      return message
    } finally {
      operation.current = false
      setBusy(false)
    }
  }, [])

  const drainSyncQueue = useCallback(function drain() {
    const now = Date.now()
    const { dispatch, prepare } = nextRepositoryRefreshWave(
      pendingSyncs.current, activeSyncs.current, repoOperations.current, now, selectedSyncPriority.current
    )

    if (prepare.length > 0) {
      const preparation = {
        startedAt: now,
        ready: workspaceClient.prepareSync(prepare).catch(() => undefined)
      }

      for (const repository of prepare) {
        const request = pendingSyncs.current.get(repository)
        if (request) {
          request.preparation = preparation
        }
      }
    }

    for (const repository of dispatch) {
      const request = pendingSyncs.current.get(repository)
      pendingSyncs.current.delete(repository)
      activeSyncs.current.add(repository)
      repoOperations.current.add(repository)
      setSyncErrors(current => ({
        ...current,
        [repository]: ''
      }))

      void Promise.resolve(request?.preparation?.ready).then(() => workspaceClient.sync(repository)).then(delta => {
        setRepositories(current => current.map(existing => existing.repository.fullName === repository
          ? mergeRepositoryDelta(existing, delta)
          : existing))
      }).catch(error => {
        setSyncErrors(current => ({
          ...current,
          [repository]: errorMessage(error)
        }))
      }).finally(() => {
        repoOperations.current.delete(repository)
        activeSyncs.current.delete(repository)
        const finishedAt = Date.now()
        lastSyncAttempts.current.set(repository, {
          startedAt: request?.startedAt ?? finishedAt,
          finishedAt
        })

        drain()
      })
    }

    setSyncing(new Set(activeSyncs.current))
    setQueued(new Set(pendingSyncs.current.keys()))
    scheduleChecks()
  }, [scheduleChecks])

  const syncRepositories = useCallback((names: string[]) => {
    const pending = names.filter(name => !activeSyncs.current.has(name) && !pendingSyncs.current.has(name))
    if (pending.length === 0) {
      return
    }

    const startedAt = Date.now()
    for (const name of pending) {
      pendingSyncs.current.set(name, {
        startedAt,
        batchable: syncedRepositories.current.has(name)
      })
    }

    checkQueue.invalidate(pending)
    publishLoadingPullChecks()

    drainSyncQueue()
  }, [checkQueue, drainSyncQueue, publishLoadingPullChecks])

  useEffect(() => {
    let cancelled = false
    void workspaceClient.load().then(workspace => {
      if (cancelled) {
        return
      }

      setRepositories(workspace.repositories)
      setCliVersion(workspace.cliVersion)
      const saved = workspace.preferences ?? defaultWorkspacePreferences
      setPreferencesState(current => ({
        ...current,
        saved
      }))

      if (isTauri()) {
        preferenceQueue.current = preferenceQueue.current.then(async () => {
          await migrateLegacyDetailWidth(() => window.localStorage, saved.detailWidth, async width => {
            const preferences = await workspaceClient.updatePreferences({
              kind: 'detailWidth',
              width
            })

            setPreferencesState(current => ({
              ...current,
              saved: preferences
            }))
          })
        })
      }

      setGithubIdentity(cachedGithubIdentity(workspace.githubLogin ?? null))

      setLoading(false)
      refreshGithubLogin()
      void run(async () => {
        setCliVersion(await probeMissingCli(workspace.cliVersion))
      })
    }).catch(error => {
      if (!cancelled) {
        setError(errorMessage(error))
        setLoading(false)
      }
    })

    return () => {
      cancelled = true
    }
  }, [refreshGithubLogin, run])

  const scheduleAutomaticRefresh = useEffectEvent(() => {
    const now = Date.now()
    const due: string[] = []
    let deadline = Infinity
    for (const snapshot of repositories) {
      const { fullName } = snapshot.repository
      if (pendingSyncs.current.has(fullName) || activeSyncs.current.has(fullName)) {
        continue
      }

      const refreshAt = repositoryRefreshAt(snapshot, viewedRepository, lastSyncAttempts.current.get(fullName), now)
      if (refreshAt <= now) {
        due.push(fullName)
      } else {
        deadline = Math.min(deadline, refreshAt)
      }
    }

    if (due.length) {
      syncRepositories(due)
    }

    if (automaticRefresh.current?.deadline === deadline) {
      return
    }

    if (automaticRefresh.current) {
      clearTimeout(automaticRefresh.current.timer)
      automaticRefresh.current = null
    }

    if (Number.isFinite(deadline)) {
      automaticRefresh.current = {
        deadline,
        timer: setTimeout(() => {
          automaticRefresh.current = null
          scheduleAutomaticRefresh()
        }, Math.max(0, deadline - now))
      }
    }
  })

  useEffect(() => {
    if (!loading) {
      scheduleAutomaticRefresh()
    }
  }, [loading, queued, repositories, syncing, viewedRepository])

  useEffect(() => () => {
    if (automaticRefresh.current) {
      clearTimeout(automaticRefresh.current.timer)
      automaticRefresh.current = null
    }
  }, [])

  function updatePreferences(change: PreferenceChange) {
    setError(null)
    setPreferencesState(current => ({
      ...current,
      pending: [...current.pending, change]
    }))

    preferenceQueue.current = preferenceQueue.current.then(async () => {
      try {
        const saved = isTauri() ? await workspaceClient.updatePreferences(change) : undefined
        setPreferencesState(current => ({
          saved: saved ?? changePreference(current.saved, change),
          pending: current.pending.filter(entry => entry !== change)
        }))
      } catch (error) {
        setPreferencesState(current => ({
          ...current,
          pending: current.pending.filter(entry => entry !== change)
        }))

        setError(errorMessage(error))
      }
    })
  }

  function checkCli() {
    return run(async () => {
      setCliVersion(await workspaceClient.checkCli())
      refreshGithubLogin()
    })
  }

  async function add(fullName: string) {
    let added = ''
    const error = await run(async () => {
      const snapshot = await workspaceClient.add(repositoryAddress(fullName))
      added = snapshot.repository.fullName
      setRepositories(current => current.some(existing => existing.repository.fullName === added)
        ? current
        : [...current, snapshot])
    }, false)

    return added ? { fullName: added } : { error: error ?? 'Another workspace action is in progress. Try again.' }
  }

  function remove(fullName: string, onRemoved: () => void) {
    return run(async () => {
      if (repoOperations.current.has(fullName)) {
        throw new Error('Wait for the repository’s current operation to finish before removing it.')
      }

      repoOperations.current.add(fullName)
      try {
        const removal = preferenceQueue.current.then(async () => {
          const warning = await workspaceClient.remove(fullName)
          setPreferencesState(current => ({
            ...current,
            saved: changePreference(current.saved, {
              kind: 'excludedRepository',
              fullName,
              excluded: false
            })
          }))

          if (warning) {
            setError(warning)
          }
        })

        preferenceQueue.current = removal.catch(() => undefined)
        await removal
        const key = fullName.toLowerCase()
        repositoryGenerations.current.set(key, (repositoryGenerations.current.get(key) ?? 0) + 1)
        pendingSyncs.current.delete(fullName)
        lastSyncAttempts.current.delete(fullName)
        setRepositories(current => current.filter(entry => entry.repository.fullName !== fullName))
        onRemoved()
      } finally {
        repoOperations.current.delete(fullName)
        drainSyncQueue()
      }
    })
  }

  const refreshPullDiscussion = useCallback(async (fullName: string, number: number) => {
    const key = fullName.toLowerCase()
    const original = currentRepositories.current.find(entry => entry.repository.fullName.toLowerCase() === key)
    if (!original) {
      throw new Error('The repository is no longer tracked.')
    }

    const generation = repositoryGenerations.current.get(key)
    const baseline = new Map(original.comments.filter(comment => comment.issueNumber === number)
      .map(comment => [comment.id, comment.updatedAt]))

    const discussion = await workspaceClient.refreshPullDiscussion(fullName, number, [...baseline.keys()])
    if (repositoryGenerations.current.get(key) !== generation
      || !currentRepositories.current.some(entry => entry.repository.id === original.repository.id && entry.repository.fullName.toLowerCase() === key)) {
      throw new Error('The repository changed while loading its discussion.')
    }

    if (discussion.comments.length || discussion.removedCommentIds.length) {
      setRepositories(current => {
        if (repositoryGenerations.current.get(key) !== generation) {
          return current
        }

        return current.map(entry => entry.repository.id === original.repository.id
          && entry.repository.fullName.toLowerCase() === key
          ? {
            ...entry,
            comments: reconcilePullDiscussionComments(entry.comments, number, baseline, discussion.comments, discussion.removedCommentIds)
          }
          : entry)
      })
    }

    return discussion
  }, [])

  async function comment(fullName: string, number: number, body: string) {
    if (repoOperations.current.has(fullName)) {
      throw new Error('Wait for the repository’s current operation to finish before posting.')
    }

    repoOperations.current.add(fullName)
    try {
      const item = await workspaceClient.comment(fullName, number, body)
      setRepositories(current => current.map(entry => entry.repository.fullName === fullName
        ? {
          ...entry,
          comments: [...entry.comments.filter(comment => comment.id !== item.id), item]
        }
        : entry))
    } finally {
      repoOperations.current.delete(fullName)
      drainSyncQueue()
    }
  }

  return {
    add,
    busy,
    checkCli,
    cliVersion,
    comment,
    error,
    githubIdentity,
    loading,
    loadingPullChecks,
    participantStatus,
    preferences,
    queued: [...queued.keys()],
    refreshGithubLogin,
    refreshPullDiscussion,
    remove,
    repositories,
    requestVisiblePullChecks,
    sync: syncRepositories,
    syncing: [...syncing.keys()],
    syncErrors,
    updatePreferences
  }
}
