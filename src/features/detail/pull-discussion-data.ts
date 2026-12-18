import type { IssueComment, PullReviewEntry } from '@/lib/bindings'

import { mergeDiscussionComments } from '@/features/repositories/pull-discussion-comments'

export function discussionTimeline(comments: readonly IssueComment[], reviews: readonly PullReviewEntry[]) {
  const entries = mergeDiscussionComments([], comments).map(comment => ({
    ...comment,
    id: `comment:${comment.id}`,
    state: null,
    path: null,
    line: null,
    kind: 'comment' as const
  }))

  const distinctReviews = new Map(reviews.map(entry => [entry.id, entry]))
  const significantReviews = [...distinctReviews.values()].filter(entry => entry.kind === 'lineComment' || entry.body.trim()
    || ['APPROVED', 'CHANGES_REQUESTED', 'DISMISSED'].includes(entry.state?.toUpperCase() ?? ''))

  return [...entries, ...significantReviews]
    .sort((left, right) => Date.parse(left.createdAt) - Date.parse(right.createdAt))
}

export function reviewLabel(state: string | null) {
  switch (state?.toUpperCase()) {
    case 'APPROVED': return 'Approved'
    case 'CHANGES_REQUESTED': return 'Changes requested'
    case 'DISMISSED': return 'Dismissed review'
    default: return 'Review'
  }
}
