import type { PullRequest, RepositoryDelta, RepositorySnapshot } from '@/lib/bindings'

function mergeRows<T>(
  cached: T[],
  changed: readonly T[],
  removed: readonly number[],
  key: (row: T) => number,
  merge = (_previous: T, incoming: T) => incoming
): T[] {
  if (!changed.length && !removed.length) {
    return cached
  }

  const rows = new Map(cached.map(row => [key(row), row]))
  for (const id of removed) {
    rows.delete(id)
  }

  for (const row of changed) {
    const id = key(row)
    const previous = rows.get(id)
    rows.set(id, previous === undefined ? row : merge(previous, row))
  }

  return [...rows.values()]
}

function mergePull(previous: PullRequest, incoming: PullRequest): PullRequest {
  const headSha = incoming.headSha ?? previous.headSha
  const checks = previous.checks
  if (checks && headSha === (checks.headSha ?? previous.headSha)
    && (!incoming.checks || Date.parse(incoming.checks.updatedAt) < Date.parse(checks.updatedAt))) {
    return {
      ...incoming,
      headSha,
      checks
    }
  }

  return incoming.headSha === headSha
    ? incoming
    : {
      ...incoming,
      headSha
    }
}

export function mergeRepositoryDelta(cached: RepositorySnapshot, delta: RepositoryDelta): RepositorySnapshot {
  const { snapshot } = delta
  return {
    ...snapshot,
    issues: mergeRows(cached.issues, snapshot.issues, delta.removedIssueNumbers, issue => issue.number),
    pullRequests: mergeRows(cached.pullRequests, snapshot.pullRequests, delta.removedPullRequestNumbers, pull => pull.number, mergePull),
    releases: mergeRows(cached.releases, snapshot.releases, delta.removedReleaseIds, release => release.id),
    alerts: mergeRows(cached.alerts, snapshot.alerts, delta.removedAlertNumbers, alert => alert.number),
    comments: mergeRows(cached.comments, snapshot.comments, delta.removedCommentIds, comment => comment.id)
  }
}
