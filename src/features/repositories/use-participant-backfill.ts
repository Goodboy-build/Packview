import { type Dispatch, type SetStateAction, useEffect, useEffectEvent, useState, useSyncExternalStore } from 'react'

import type { GithubIdentity } from './github-identity'
import type { ParticipantDelta, RepositorySnapshot } from '@/lib/bindings'

import { workspaceClient } from '@/lib/workspace-client'

import { mergeParticipantDelta, nextParticipantRetryAt, type ParticipantAttempt, participantAttempt, participantRetryDelayMs, type ParticipantStatus, pendingParticipantSnapshot } from './participant-backfill'

const batchDelayMs = 600
const emptyScope = new Set<string>()

function subscribeToNetwork(listener: () => void) {
  window.addEventListener('online', listener)
  window.addEventListener('offline', listener)
  return () => {
    window.removeEventListener('online', listener)
    window.removeEventListener('offline', listener)
  }
}

function isOnline() {
  return navigator.onLine
}

export function useParticipantBackfill(
  repositories: readonly RepositorySnapshot[],
  preferred: ReadonlySet<string>,
  identity: GithubIdentity,
  setRepositories: Dispatch<SetStateAction<RepositorySnapshot[]>>
) {
  const [attempts, setAttempts] = useState<ReadonlyMap<number, ParticipantAttempt>>(() => new Map())
  const [working, setWorking] = useState<number | null>(null)
  const [eligibilityTime, setEligibilityTime] = useState(0)
  const online = useSyncExternalStore(subscribeToNetwork, isOnline, () => true)
  const login = identity.login?.toLowerCase()

  const finish = useEffectEvent((snapshot: RepositorySnapshot, requestedLogin: string, delta?: ParticipantDelta) => {
    if (delta) {
      setRepositories(current => current.map(repository => mergeParticipantDelta(repository, snapshot, delta)))
    }

    const now = Date.now()
    const retryAfter = !delta || (delta.pending && delta.patches.length === 0)
      ? now + participantRetryDelayMs
      : 0

    setAttempts(current => {
      const previous = participantAttempt(snapshot, requestedLogin, current)
      return new Map(current).set(snapshot.repository.id, {
        ...previous,
        completed: previous.completed + 1,
        retryAfter
      })
    })

    setEligibilityTime(now)
    setWorking(null)
  })

  useEffect(() => {
    if (!online || !login || identity.status !== 'available' || working !== null) {
      return
    }

    const now = Date.now()
    const next = pendingParticipantSnapshot(repositories, preferred, login, attempts, now)
    if (!next) {
      const retryAt = nextParticipantRetryAt(repositories, login, attempts, now)
      if (retryAt !== undefined) {
        const retryTimer = setTimeout(() => setEligibilityTime(Date.now()), retryAt - now)
        return () => clearTimeout(retryTimer)
      }

      return
    }

    const timer = setTimeout(() => {
      setEligibilityTime(Date.now())
      setWorking(next.repository.id)
      void workspaceClient.refreshParticipants(next.repository.fullName).then(
        delta => finish(next, login, delta),
        () => finish(next, login)
      )
    }, batchDelayMs)

    return () => clearTimeout(timer)
  }, [attempts, eligibilityTime, identity.status, login, online, preferred, repositories, working])

  return (scope: readonly RepositorySnapshot[]): ParticipantStatus => {
    if (!scope.some(snapshot => snapshot.participantsPending)) {
      return 'complete'
    }

    if (online && (identity.status === 'checking' || scope.some(snapshot => snapshot.repository.id === working)
      || (login && identity.status === 'available' && pendingParticipantSnapshot(scope, emptyScope, login, attempts, eligibilityTime)))) {
      return 'loading'
    }

    return 'unavailable'
  }
}
