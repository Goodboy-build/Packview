import type { IssueComment } from '@/lib/bindings'

export function mergeDiscussionComments(cached: readonly IssueComment[], refreshed: readonly IssueComment[]) {
  const comments = new Map(cached.map(comment => [comment.id, comment]))

  for (const comment of refreshed) {
    const previous = comments.get(comment.id)
    if (!previous || previous.updatedAt <= comment.updatedAt) {
      comments.set(comment.id, comment)
    }
  }

  return [...comments.values()]
}

export function reconcilePullDiscussionComments(
  current: readonly IssueComment[],
  number: number,
  baseline: ReadonlyMap<number, string>,
  refreshed: readonly IssueComment[],
  removedIds: readonly number[]
) {
  const removed = new Set(removedIds)
  const retained = current.filter(comment => comment.issueNumber !== number
    || !removed.has(comment.id) || baseline.get(comment.id) !== comment.updatedAt)

  return mergeDiscussionComments(retained, refreshed.filter(comment => comment.issueNumber === number))
}
