import { describe, expect, it } from 'vitest'

import type { Issue, RepositorySnapshot } from '@/lib/bindings'

import { mergeParticipantDelta, nextParticipantRetryAt, type ParticipantAttempt, participantAttempt, participantRetryDelayMs, pendingParticipantSnapshot } from '../participant-backfill'

const firstVersion = '2026-12-18T18:00:00Z'
const secondVersion = '2026-12-18T19:00:00Z'

function snapshot(id: number, version = firstVersion): RepositorySnapshot {
  const fullName = `pack/repo-${id}`
  const issue: Issue = {
    number: 1,
    title: 'Sample',
    body: null,
    state: 'open',
    url: `https://github.com/${fullName}/issues/1`,
    author: null,
    labels: [],
    createdAt: firstVersion,
    updatedAt: version,
    closedAt: null
  }

  const status = {
    lastSyncedAt: version,
    error: null
  }

  return {
    repository: {
      id,
      fullName,
      description: null,
      private: false,
      url: `https://github.com/${fullName}`
    },
    issues: [issue],
    pullRequests: [{
      ...issue,
      number: 2,
      mergedAt: null,
      draft: false
    }],
    releases: [],
    alerts: [],
    comments: [],
    issuesStatus: status,
    pullRequestsStatus: status,
    releasesStatus: status,
    alertsStatus: status,
    alertsAvailability: 'unknown',
    commentsStatus: status,
    participantsPending: true
  }
}

describe('participant backfill', () => {
  it('prioritizes the currently scoped repository over older pending work', () => {
    const first = snapshot(1)
    const second = snapshot(2)
    const repositories = [first, second]
    const preferred = new Set([second.repository.fullName])
    expect(pendingParticipantSnapshot(repositories, preferred, 'login', new Map(), 0)).toBe(second)
  })

  it('continues successful work at a fair pace even past four batches', () => {
    const first = snapshot(1)
    const second = snapshot(2)
    const attempts = new Map<number, ParticipantAttempt>([[1, {
      ...participantAttempt(first, 'login', new Map()),
      completed: 8
    }]])

    const scope = new Set([first.repository.fullName])
    expect(pendingParticipantSnapshot([first, second], scope, 'login', attempts, 0)).toBe(second)
    expect(pendingParticipantSnapshot([first], scope, 'login', attempts, 0)).toBe(first)
  })

  it('stops stalled work for five minutes without preventing after an account switch', () => {
    const first = snapshot(1)
    const attempts = new Map<number, ParticipantAttempt>([[1, {
      ...participantAttempt(first, 'login', new Map()),
      completed: 1,
      retryAfter: participantRetryDelayMs
    }]])

    const scope = new Set<string>()
    expect(pendingParticipantSnapshot([first], scope, 'login', attempts, 1000)).toBeUndefined()
    const changed = snapshot(1, secondVersion)
    expect(pendingParticipantSnapshot([changed], scope, 'login', attempts, 1000)).toBeUndefined()
    expect(pendingParticipantSnapshot([changed], scope, 'login', attempts, participantRetryDelayMs)).toBe(changed)
    expect(pendingParticipantSnapshot([first], scope, 'new-account', attempts, 1000)).toBe(first)
  })

  it('only wakes for the earliest leased repository that still needs work', () => {
    const first = snapshot(1)
    const second = snapshot(2)
    const attempts = new Map<number, ParticipantAttempt>([
      [1, {
        ...participantAttempt(first, 'login', new Map()),
        retryAfter: 5000
      }],
      [2, {
        ...participantAttempt(second, 'login', new Map()),
        retryAfter: 3000
      }]
    ])

    expect(nextParticipantRetryAt([first, second], 'login', attempts, 1000)).toBe(3000)
    expect(nextParticipantRetryAt([first, second], 'login', attempts, 3000)).toBe(5000)
    expect(nextParticipantRetryAt([{
      ...first,
      participantsPending: false
    }], 'login', attempts, 1000)).toBeUndefined()

    expect(nextParticipantRetryAt([first, second], 'new-account', attempts, 1000)).toBeUndefined()
  })

  it('patches participant fields without touching newer rows or another repository', () => {
    const requested = snapshot(1)
    const updated = snapshot(1, secondVersion)
    const other = snapshot(2)
    const delta = {
      patches: [{
        number: 1,
        pull: false,
        updatedAt: firstVersion,
        assignees: ['team-member']
      }, {
        number: 2,
        pull: true,
        updatedAt: firstVersion,
        requestedReviewers: []
      }],
      pending: false
    }

    expect(mergeParticipantDelta(other, requested, delta)).toBe(other)
    const overlap = mergeParticipantDelta(updated, requested, delta)
    expect(overlap.issues).toEqual(updated.issues)
    expect(overlap.pullRequests).toEqual(updated.pullRequests)
    expect(overlap.participantsPending).toBe(true)

    const received = mergeParticipantDelta(requested, requested, delta)
    expect(received.issues[0].assignees).toEqual(['team-member'])
    expect(received.pullRequests[0].requestedReviewers).toEqual([])
    expect(received.pullRequests[0].reviewersVersion).toBe(firstVersion)
    expect(received.participantsPending).toBe(false)
  })
})
