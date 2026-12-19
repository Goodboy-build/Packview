import { describe, expect, it, vi } from 'vitest'

import type { PullDiscussion, PullReviewEntry } from '@/lib/bindings'

import { createPullDiscussionStore } from '../use-pull-discussion'

const review: PullReviewEntry = {
  id: 'review:1',
  kind: 'review',
  author: 'mona',
  authorAvatarUrl: null,
  body: 'Ready to merge',
  url: '',
  createdAt: '2026-12-01T10:00:00Z',
  updatedAt: null,
  state: 'APPROVED',
  path: null,
  line: null,
  replyToId: null,
  reviewId: null
}

const discussion: PullDiscussion = {
  comments: [],
  removedCommentIds: [],
  reviews: [review],
  errors: []
}

function pendingDiscussion() {
  let resolve!: (value: PullDiscussion) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<PullDiscussion>((onResolve, onReject) => {
    resolve = onResolve
    reject = onReject
  })

  return {
    promise,
    resolve,
    reject
  }
}

describe('pull request discussion requests', () => {
  it('deduplicates in-flight refreshes and opens a new request only after the previous one settles', async () => {
    const load = vi.fn().mockResolvedValue(discussion)
    const cached = vi.fn().mockResolvedValue([])
    const store = createPullDiscussionStore(load, cached)
    const first = store.refresh('Pack/Repo', 42)

    expect(store.refresh('pack/repo', 42)).toBeUndefined()
    await first
    expect(load).toHaveBeenCalledExactlyOnceWith('Pack/Repo', 42)
    expect(cached).toHaveBeenCalledTimes(1)
    expect(store.snapshot().get('pack/repo#42')?.status).toBe('ready')

    const reopening = store.refresh('Pack/Repo', 42)
    expect(store.snapshot().get('pack/repo#42')?.reviews).toEqual([review])
    await reopening
    expect(load).toHaveBeenCalledTimes(2)
  })

  it('shows cached reviews while the live request is pending and retains them offline', async () => {
    const refresh = pendingDiscussion()
    const store = createPullDiscussionStore(() => refresh.promise, async () => [review])
    const finished = store.refresh('pack/repo', 42)

    await vi.waitFor(() => expect(store.snapshot().get('pack/repo#42')).toEqual({
      reviews: [review],
      status: 'loading'
    }))

    refresh.reject(new Error('Offline'))
    await finished
    expect(store.snapshot().get('pack/repo#42')).toEqual({
      reviews: [review],
      status: 'unavailable'
    })
  })

  it('keeps concurrent results scoped and discards a late response from a removed repository', async () => {
    const first = pendingDiscussion()
    const second = pendingDiscussion()
    const store = createPullDiscussionStore(name => name === 'pack/removed' ? first.promise : second.promise, async () => [])
    const removed = store.refresh('pack/removed', 42)
    const visible = store.refresh('pack/visible', 42)

    store.retainRepositories(['pack/visible'])
    second.resolve(discussion)
    await visible
    first.resolve(discussion)
    await removed

    expect([...store.snapshot().keys()]).toEqual(['pack/visible#42'])
  })

  it('keeps partial review data and reports a partial refresh state', async () => {
    const store = createPullDiscussionStore(async () => ({
      ...discussion,
      errors: ['Comments unavailable']
    }), async () => [])

    await store.refresh('pack/repo', 42)
    expect(store.snapshot().get('pack/repo#42')).toEqual({
      reviews: [review],
      status: 'partial'
    })
  })
})
