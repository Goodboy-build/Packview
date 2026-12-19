import type { RepositorySnapshot, SyncStatus } from '@/lib/bindings'

export function scopedAlertStatuses(
  snapshots: readonly Pick<RepositorySnapshot, 'repository' | 'alertsStatus'>[],
  syncErrors: Readonly<Record<string, string>>
): SyncStatus[] {
  return snapshots.map(({ repository, alertsStatus }) => {
    const error = syncErrors[repository.fullName]
    return error
      ? {
        ...alertsStatus,
        error
      }
      : alertsStatus
  })
}
