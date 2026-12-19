import { describe, expect, it } from 'vitest'

import type { IssueComment } from '@/lib/bindings'

import { mergeDiscussionComments, reconcilePullDiscussionComments } from '../pull-discussion-comments'

function comment(id: number, body: string, updatedAt = '2026-12-01T10:00:00Z'): IssueComment {
  return {
    id,
    issueNumber: 42,
    body,
    updatedAt,
    url: '',
    author: null,
    createdAt: '2026-12-01T10:00:00Z'
  }
}

describe('cached discussion comments', () => {
  it('merges newer edits and preserves cached rows omitted by a refresh', () => {
    const edited = comment(1, 'Edited', '2026-12-02T10:00:00Z')
    const unrelated = comment(2, 'Other discussion')
    const latest = comment(3, 'New reply')

    expect(mergeDiscussionComments([comment(1, 'Original'), unrelated], [edited, latest]))
      .toEqual([edited, unrelated, latest])

    expect(mergeDiscussionComments([edited, unrelated, latest], [comment(1, 'Stale original')]))
      .toEqual([edited, unrelated, latest])
  })

  it('only removes known unchanged comments from the refreshed pull request', () => {
    const deleted = comment(1, 'Deleted')
    const concurrentEdit = comment(2, 'Still here', '2026-12-03T10:00:00Z')
    const concurrentAddition = comment(3, 'Added during refresh')
    const elsewhere = {
      ...comment(4, 'Another issue'),
      issueNumber: 43
    }

    const refreshed = comment(5, 'New from GitHub')
    const baseline = new Map([
      [deleted.id, deleted.updatedAt],
      [concurrentEdit.id, deleted.updatedAt],
      [elsewhere.id, elsewhere.updatedAt]
    ])

    expect(reconcilePullDiscussionComments(
      [deleted, concurrentEdit, concurrentAddition, elsewhere],
      42,
      baseline,
      [refreshed],
      [1, 2, 3, 4]
    )).toEqual([concurrentEdit, concurrentAddition, elsewhere, refreshed])
  })

})
