import type { RepositorySnapshot } from '@/lib/bindings'

type Activity = { createdAt: string, updatedAt?: string, publishedAt?: string | null }

type ActivityCollections = Pick<RepositorySnapshot, 'issues' | 'pullRequests' | 'releases' | 'alerts' | 'comments'>

const latestActivity = new WeakMap<readonly Activity[], number>()

function timestamp(value?: string | null) {
  return value ? Date.parse(value) || 0 : 0
}

function latestActivityAt(items: readonly Activity[]) {
  const cached = latestActivity.get(items)
  if (cached !== undefined) {
    return cached
  }

  const latest = items.reduce((date, item) => Math.max(date, timestamp(item.updatedAt), timestamp(item.publishedAt),
    timestamp(item.createdAt)), 0)

  latestActivity.set(items, latest)
  return latest
}

export function latestRepositoryActivityAt({ issues, pullRequests, releases, alerts, comments }: ActivityCollections) {
  return Math.max(...[issues, pullRequests, releases, alerts, comments].map(latestActivityAt))
}
