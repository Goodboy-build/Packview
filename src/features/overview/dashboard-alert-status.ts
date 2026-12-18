import type { DashboardAlertStatus } from '@/features/dashboard/dashboard'
import type { AlertsAvailability, SyncStatus } from '@/lib/bindings'

export interface ScopedAlertStatus extends SyncStatus {
  availability?: AlertsAvailability
}

export function dashboardAlertStatus(statuses?: readonly ScopedAlertStatus[]): DashboardAlertStatus | undefined {
  if (!statuses?.length) {
    return undefined
  }

  const monitored = statuses.filter(status => status.availability !== 'disabled')
  if (!monitored.length) {
    return 'disabled'
  }

  const cached = monitored.filter(status => status.availability !== 'inaccessible' && status.lastSyncedAt)
  if (cached.length === 0) {
    return 'unavailable'
  }

  const errors = cached.filter(status => status.error).length
  if (cached.length < monitored.length || (errors > 0 && errors < cached.length)) {
    return 'partial'
  }

  return errors ? 'stale' : 'available'
}
