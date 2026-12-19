import type { ParticipantDelta, ParticipantPatch, RepositorySnapshot } from '@/lib/bindings'

export const participantRetryDelayMs = 5 * 60 * 1000

export type ParticipantStatus = 'loading' | 'unavailable' | 'complete'

export interface ParticipantAttempt {
  version: string
  completed: number
  retryAfter: number
  login: string
}

function activityVersion(snapshot: RepositorySnapshot): string {
  return JSON.stringify([snapshot.issuesStatus.lastSyncedAt, snapshot.pullRequestsStatus.lastSyncedAt])
}

export function participantAttempt(
  snapshot: RepositorySnapshot,
  login: string,
  attempts: ReadonlyMap<number, ParticipantAttempt>
): ParticipantAttempt {
  const version = activityVersion(snapshot)
  const existing = attempts.get(snapshot.repository.id)
  return existing?.version === version && existing.login === login
    ? existing
    : {
      version,
      completed: 0,
      retryAfter: existing?.login === login ? existing.retryAfter : 0,
      login
    }
}

export function pendingParticipantSnapshot(
  snapshots: readonly RepositorySnapshot[],
  preferred: ReadonlySet<string>,
  login: string,
  attempts: ReadonlyMap<number, ParticipantAttempt>,
  now: number
): RepositorySnapshot | undefined {
  let selected: RepositorySnapshot | undefined
  let selectedRank = Infinity
  for (const snapshot of snapshots) {
    if (!snapshot.participantsPending) {
      continue
    }

    const attempt = participantAttempt(snapshot, login, attempts)
    if (attempt.retryAfter > now) {
      continue
    }

    const rank = (preferred.has(snapshot.repository.fullName) ? 0 : 1) + attempt.completed
    if (rank < selectedRank) {
      selected = snapshot
      selectedRank = rank
    }
  }

  return selected
}

export function nextParticipantRetryAt(
  snapshots: readonly RepositorySnapshot[],
  login: string,
  attempts: ReadonlyMap<number, ParticipantAttempt>,
  now: number
): number | undefined {
  let earliest = Infinity
  for (const snapshot of snapshots) {
    if (snapshot.participantsPending) {
      const { retryAfter } = participantAttempt(snapshot, login, attempts)
      if (retryAfter > now) {
        earliest = Math.min(earliest, retryAfter)
      }
    }
  }

  return Number.isFinite(earliest) ? earliest : undefined
}

export function mergeParticipantDelta(
  current: RepositorySnapshot,
  requested: RepositorySnapshot,
  delta: ParticipantDelta
): RepositorySnapshot {
  if (current.repository.id !== requested.repository.id || current.repository.fullName !== requested.repository.fullName) {
    return current
  }

  const issues = new Map<number, ParticipantPatch>()
  const pulls = new Map<number, ParticipantPatch>()
  for (const patch of delta.patches) {
    (patch.pull ? pulls : issues).set(patch.number, patch)
  }

  const participantsPending = activityVersion(current) === activityVersion(requested)
    ? delta.pending
    : current.participantsPending

  return {
    ...current,
    participantsPending,
    issues: issues.size > 0
      ? current.issues.map(issue => {
        const patch = issues.get(issue.number)
        return patch?.assignees !== undefined && patch.updatedAt === issue.updatedAt
          ? {
            ...issue,
            assignees: patch.assignees
          }
          : issue
      })
      : current.issues,
    pullRequests: pulls.size > 0
      ? current.pullRequests.map(pull => {
        const patch = pulls.get(pull.number)
        return patch?.updatedAt === pull.updatedAt
          ? {
            ...pull,
            assignees: patch.assignees ?? pull.assignees,
            requestedReviewers: patch.requestedReviewers ?? pull.requestedReviewers,
            reviewersVersion: patch.requestedReviewers === undefined ? pull.reviewersVersion : patch.updatedAt
          }
          : pull
      })
      : current.pullRequests
  }
}
