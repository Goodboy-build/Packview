import type { RepositorySnapshot } from '@/lib/bindings'

export function getInitialSync(
  repositories: readonly RepositorySnapshot[],
  syncing: readonly string[],
  queued: readonly string[]
): 'syncing' | 'queued' | null {
  const unsynced = repositories.filter(snapshot => [
    snapshot.issuesStatus,
    snapshot.pullRequestsStatus,
    snapshot.releasesStatus,
    snapshot.alertsStatus,
    snapshot.commentsStatus
  ].every(status => status.lastSyncedAt === null))

  if (unsynced.some(snapshot => syncing.includes(snapshot.repository.fullName))) {
    return 'syncing'
  }

  return unsynced.some(snapshot => queued.includes(snapshot.repository.fullName)) ? 'queued' : null
}
