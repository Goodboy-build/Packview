import type { FeedItem } from '@/features/overview/feed-items'

export const severities = ['critical', 'high', 'medium', 'low', 'unknown'] as const
const dayCount = 30

function dayKey(date: Date) {
  return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`
}

export function dashboardCalendar(now: Date) {
  const days = Array.from({ length: dayCount }, (_, index) =>
    new Date(now.getFullYear(), now.getMonth(), now.getDate() - (dayCount - 1 - index)))

  const indexes = new Map(days.map((day, index) => [dayKey(day), index]))
  return {
    days,
    indexFor: (timestamp: string) => indexes.get(dayKey(new Date(timestamp)))
  }
}

export function dashboardAlertSeverity(severity: string | null) {
  const lower = severity?.toLowerCase()
  const normalized = lower === 'moderate' ? 'medium' : lower
  return severities.find(value => value === normalized) ?? 'unknown'
}

export function dashboardActivityTimestamp(item: FeedItem) {
  return item.kind === 'release'
    ? (item.state === 'published' || item.state === 'prerelease') && item.publishedAt
    : item.createdAt
}

export function summarizeDashboard(items: readonly FeedItem[], now = new Date()) {
  const { days, indexFor } = dashboardCalendar(now)
  const trends = {
    issue: Array<number>(dayCount).fill(0),
    pull: Array<number>(dayCount).fill(0),
    release: Array<number>(dayCount).fill(0)
  }

  const alerts = {
    critical: 0,
    high: 0,
    medium: 0,
    low: 0,
    unknown: 0
  }

  let openIssues = 0
  let openPulls = 0
  let openAlerts = 0
  for (const item of items) {
    if (item.kind === 'alert') {
      if (item.state === 'open') {
        openAlerts++
        alerts[dashboardAlertSeverity(item.severity)]++
      }

      continue
    }

    if (item.kind === 'issue' && item.state === 'open') {
      openIssues++
    }

    if (item.kind === 'pull' && (item.state === 'open' || item.state === 'draft')) {
      openPulls++
    }

    const timestamp = dashboardActivityTimestamp(item)

    if (timestamp) {
      const index = indexFor(timestamp)
      if (index !== undefined) {
        trends[item.kind][index]++
      }
    }
  }

  return {
    days,
    trends,
    alerts,
    openIssues,
    openPulls,
    openAlerts,
    peak: Math.max(0, ...trends.issue, ...trends.pull, ...trends.release)
  }
}
