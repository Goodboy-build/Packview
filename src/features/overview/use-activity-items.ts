import { useState } from 'react'

import type { RepositorySnapshot } from '@/lib/bindings'

import { collectFeedItems } from './feed-items'

export function sameActivity(left: RepositorySnapshot, right: RepositorySnapshot) {
  if (left === right) {
    return true
  }

  const leftPins = left.pinnedIssueNumbers ?? []
  const rightPins = right.pinnedIssueNumbers ?? []
  return left.repository.id === right.repository.id && left.repository.fullName === right.repository.fullName
    && left.issues === right.issues && left.pullRequests === right.pullRequests
    && left.releases === right.releases && left.alerts === right.alerts
    && left.alertsAvailability === right.alertsAvailability && left.comments === right.comments
    && leftPins.length === rightPins.length && leftPins.every(number => rightPins.includes(number))
}

export function useActivityItems(snapshots: readonly RepositorySnapshot[]) {
  const [feed, setFeed] = useState(() => ({
    snapshots,
    items: collectFeedItems(snapshots)
  }))

  if (snapshots === feed.snapshots || (snapshots.length === feed.snapshots.length
    && snapshots.every((snapshot, index) => sameActivity(snapshot, feed.snapshots[index])))) {
    return feed.items
  }

  const items = collectFeedItems(snapshots)
  setFeed({
    snapshots,
    items
  })

  return items
}
