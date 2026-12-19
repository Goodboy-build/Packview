import type { RepositorySnapshot } from '@/lib/bindings'

import { latestRepositoryActivityAt } from './repository-activity'

const minute = 60_000
const day = 24 * 60 * minute
const backgroundBatchWindow = 15_000
const minimumRest = 30_000

export interface RefreshAttempt {
  startedAt: number
  finishedAt: number
}

function timestamp(value?: string | null) {
  return value ? Date.parse(value) || 0 : 0
}

export function repositoryRefreshAt(
  snapshot: RepositorySnapshot,
  viewedRepository: string | null,
  attempt: RefreshAttempt | undefined,
  now: number
) {
  if (snapshot.repository.ownerType === undefined && !attempt) {
    return 0
  }

  const lastRefresh = attempt?.startedAt ?? Math.max(...[
    snapshot.issuesStatus,
    snapshot.pullRequestsStatus,
    snapshot.releasesStatus,
    snapshot.alertsStatus,
    snapshot.commentsStatus
  ].map(status => timestamp(status.lastSyncedAt)))

  if (!lastRefresh) {
    return 0
  }

  if (snapshot.repository.fullName === viewedRepository) {
    return Math.max(lastRefresh + 2 * minute, (attempt?.finishedAt ?? 0) + minimumRest)
  }

  const lastActivity = latestRepositoryActivityAt(snapshot)

  const age = lastActivity ? now - lastActivity : 8 * day
  let interval = 15 * minute
  if (age <= 7 * day) {
    interval = 5 * minute
  } else if (age >= 30 * day) {
    interval = 60 * minute
  }

  const due = Math.max(lastRefresh + interval, (attempt?.finishedAt ?? 0) + minimumRest)
  return Math.ceil(due / backgroundBatchWindow) * backgroundBatchWindow
}
