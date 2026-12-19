import type { Issue, PullRequest, RepositoryDelta, RepositorySnapshot } from '@/lib/bindings'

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

function mergeIssue(previous: Issue, incoming: Issue): Issue {
  return previous.updatedAt === incoming.updatedAt && incoming.assignees === undefined && previous.assignees !== undefined
    ? {
      ...incoming,
      assignees: previous.assignees
    }
    : incoming
}

function mergePull(previous: PullRequest, incoming: PullRequest): PullRequest {
  const headSha = incoming.headSha ?? previous.headSha
  const sameActivityVersion = previous.updatedAt === incoming.updatedAt
  const assignees = incoming.assignees ?? (sameActivityVersion ? previous.assignees : undefined)
  const preserveReviewers = sameActivityVersion && (incoming.requestedReviewers === undefined
    || (previous.reviewersVersion === incoming.updatedAt && incoming.reviewersVersion !== incoming.updatedAt))

  const requestedReviewers = preserveReviewers ? previous.requestedReviewers : incoming.requestedReviewers
  const reviewersVersion = preserveReviewers ? previous.reviewersVersion : incoming.reviewersVersion
  const checks = previous.checks
  if (checks && headSha === (checks.headSha ?? previous.headSha)
    && (!incoming.checks || Date.parse(incoming.checks.updatedAt) < Date.parse(checks.updatedAt))) {
    return {
      ...incoming,
      headSha,
      assignees,
      requestedReviewers,
      reviewersVersion,
      checks
    }
  }

  return incoming.headSha === headSha && incoming.assignees === assignees && incoming.requestedReviewers === requestedReviewers
    && incoming.reviewersVersion === reviewersVersion
    ? incoming
    : {
      ...incoming,
      headSha,
      assignees,
      requestedReviewers,
      reviewersVersion
    }
}

export function mergeRepositoryDelta(cached: RepositorySnapshot, delta: RepositoryDelta): RepositorySnapshot {
  const { snapshot } = delta
  return {
    ...snapshot,
    repository: {
      ...snapshot.repository,
      ownerType: snapshot.repository.ownerType ?? cached.repository.ownerType
    },
    pinnedIssueNumbers: snapshot.pinnedIssueNumbers ?? cached.pinnedIssueNumbers,
    issues: mergeRows(cached.issues, snapshot.issues, delta.removedIssueNumbers, issue => issue.number, mergeIssue),
    pullRequests: mergeRows(cached.pullRequests, snapshot.pullRequests, delta.removedPullRequestNumbers, pull => pull.number, mergePull),
    releases: mergeRows(cached.releases, snapshot.releases, delta.removedReleaseIds, release => release.id),
    alerts: mergeRows(cached.alerts, snapshot.alerts, delta.removedAlertNumbers, alert => alert.number),
    comments: mergeRows(cached.comments, snapshot.comments, delta.removedCommentIds, comment => comment.id)
  }
}
