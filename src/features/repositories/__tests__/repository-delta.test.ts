import { describe, expect, it } from 'vitest'

import type { PullRequest, RepositoryDelta, RepositorySnapshot } from '@/lib/bindings'

import { mergeRepositoryDelta } from '../repository-delta'

const createdAt = '2026-12-01T10:00:00Z'
const updatedAt = '2026-12-10T10:00:00Z'
const status = {
  error: null,
  lastSyncedAt: updatedAt
}

const pull: PullRequest = {
  number: 1,
  title: 'Cached pull request',
  state: 'OPEN',
  url: '',
  body: null,
  author: null,
  labels: [],
  createdAt,
  updatedAt,
  closedAt: null,
  mergedAt: null,
  draft: false,
  headSha: 'head-1',
  checks: {
    headSha: 'head-1',
    status: 'ready',
    checkedAt: updatedAt,
    updatedAt,
    jobs: [{
      state: 'SUCCESS',
      name: 'CI',
      workflow: null
    }]
  }
}

const metadata: RepositorySnapshot = {
  repository: {
    id: 1,
    fullName: 'acme/repo',
    url: 'https://github.com/acme/repo',
    description: null,
    private: true
  },
  issues: [],
  pullRequests: [],
  releases: [],
  alerts: [],
  comments: [],
  issuesStatus: status,
  pullRequestsStatus: status,
  releasesStatus: status,
  alertsStatus: status,
  alertsAvailability: 'enabled',
  commentsStatus: status
}

const emptyDelta: RepositoryDelta = {
  snapshot: metadata,
  removedIssueNumbers: [],
  removedPullRequestNumbers: [],
  removedCommentIds: [],
  removedReleaseIds: [],
  removedAlertNumbers: []
}

describe('mergeRepositoryDelta', () => {
  it('updates metadata and retains cached rows for an empty delta', () => {
    const cached = {
      ...metadata,
      pullRequests: [pull],
      pullRequestsStatus: {
        ...status,
        error: 'Offline'
      }
    }

    const merged = mergeRepositoryDelta(cached, emptyDelta)
    expect(merged.pullRequests).toBe(cached.pullRequests)
    expect(merged.pullRequestsStatus).toBe(status)
    expect(merged.issues).toBe(cached.issues)
  })

  it('removes explicit deletions and retains fresh CI only for the same head', () => {
    const cached = {
      ...metadata,
      pullRequests: [pull, {
        ...pull,
        number: 2
      }, {
        ...pull,
        number: 3
      }]
    }

    const changed = {
      ...pull,
      title: 'Updated title',
      checks: undefined
    }

    const merged = mergeRepositoryDelta(cached, {
      ...emptyDelta,
      snapshot: {
        ...metadata,
        pullRequests: [changed, {
          ...changed,
          number: 2,
          headSha: 'head-2'
        }]
      },
      removedPullRequestNumbers: [3]
    })

    expect(merged.pullRequests.map(item => item.number)).toEqual([1, 2])
    expect(merged.pullRequests[0].title).toBe('Updated title')
    expect(merged.pullRequests[0].checks).toBe(pull.checks)
    expect(merged.pullRequests[1].checks).toBeUndefined()
  })
})
