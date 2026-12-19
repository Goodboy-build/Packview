import type { FeedItem } from '@/features/overview/feed-items'
import type { Repository } from '@/lib/bindings'

import { dashboardActivityTimestamp, dashboardAlertSeverity, dashboardCalendar, severities } from './dashboard-summary'

export interface RepositoryHealthRow {
  repository: Repository
  openIssues: number
  openPulls: number
  recentReleases: number
  openAlerts: number
  alerts: Record<(typeof severities)[number], number>
  activity: number[]
}

export type RepositoryHealthSort = 'severity' | 'issues' | 'pulls' | 'name'
export type RepositoryHealthSortDirection = 'asc' | 'desc'

export function summarizeRepositoryHealthDashboard(
  repositories: readonly Repository[],
  items: readonly FeedItem[],
  now = new Date()
) {
  const { days, indexFor } = dashboardCalendar(now)
  const trends = {
    issue: Array<number>(days.length).fill(0),
    pull: Array<number>(days.length).fill(0),
    release: Array<number>(days.length).fill(0),
    alert: Array<number>(days.length).fill(0)
  }

  const rows = new Map<string, RepositoryHealthRow>()
  for (const repository of repositories) {
    rows.set(repository.fullName.toLowerCase(), {
      repository,
      openIssues: 0,
      openPulls: 0,
      recentReleases: 0,
      openAlerts: 0,
      alerts: {
        critical: 0,
        high: 0,
        medium: 0,
        low: 0,
        unknown: 0
      },
      activity: Array<number>(days.length).fill(0)
    })
  }

  for (const item of items) {
    const row = rows.get(item.repo.toLowerCase())
    if (!row) {
      continue
    }

    switch (item.kind) {
      case 'issue':
        if (item.state === 'open') {
          row.openIssues++
        }

        break
      case 'pull':
        if (item.state === 'open' || item.state === 'draft') {
          row.openPulls++
        }

        break
      case 'alert':
        if (item.state !== 'open') {
          continue
        }

        row.openAlerts++
        row.alerts[dashboardAlertSeverity(item.severity)]++
        break
    }

    const timestamp = dashboardActivityTimestamp(item)
    const index = timestamp ? indexFor(timestamp) : undefined
    if (index !== undefined) {
      row.activity[index]++
      trends[item.kind][index]++
      if (item.kind === 'release') {
        row.recentReleases++
      }
    }
  }

  return {
    rows: [...rows.values()],
    days,
    trends
  }
}

const nameOrder = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: 'base'
})

const comparisons: Record<Exclude<RepositoryHealthSort, 'name'>, (left: RepositoryHealthRow, right: RepositoryHealthRow) => number> = {
  severity: (left, right) => {
    for (const severity of severities) {
      const difference = left.alerts[severity] - right.alerts[severity]
      if (difference) {
        return difference
      }
    }

    return 0
  },
  issues: (left, right) => left.openIssues - right.openIssues,
  pulls: (left, right) => left.openPulls - right.openPulls
}

export function sortRepositoryHealth(
  rows: readonly RepositoryHealthRow[],
  sort: RepositoryHealthSort,
  direction: RepositoryHealthSortDirection = sort === 'name' ? 'asc' : 'desc'
) {
  const sign = direction === 'asc' ? 1 : -1
  const nameSign = sort === 'name' ? sign : 1
  return [...rows].sort((left, right) => {
    if (sort !== 'name') {
      const byMetric = comparisons[sort](left, right)
      if (byMetric) {
        return sign * byMetric
      }
    }

    return nameSign * nameOrder.compare(left.repository.fullName, right.repository.fullName)
  })
}
