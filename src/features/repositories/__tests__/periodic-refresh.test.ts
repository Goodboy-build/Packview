import { describe, expect, it } from 'vitest'

import type { RepositorySnapshot } from '@/lib/bindings'

import { repositoryRefreshAt } from '../periodic-refresh'

const minute = 60_000
const day = 24 * 60 * minute
const now = Date.parse('2026-12-18T12:00:00Z')
const syncedAt = now - minute
const iso = (ms: number) => new Date(ms).toISOString()

function repository(lastSyncedAt: string | null, commentAt?: number): RepositorySnapshot {
  const status = {
    error: null,
    lastSyncedAt
  }

  return {
    repository: {
      id: 1,
      fullName: 'pack/repo',
      description: null,
      private: false,
      ownerType: 'Organization',
      url: 'https://github.com/pack/repo'
    },
    issues: [],
    pullRequests: [],
    releases: [],
    alerts: [],
    comments: commentAt === undefined
      ? []
      : [{
        id: 1,
        issueNumber: 1,
        body: '',
        author: null,
        url: '',
        createdAt: iso(now - 90 * day),
        updatedAt: iso(commentAt)
      }],
    issuesStatus: status,
    pullRequestsStatus: status,
    releasesStatus: status,
    alertsStatus: status,
    alertsAvailability: 'enabled',
    commentsStatus: status
  }
}

describe('repositoryRefreshAt', () => {
  it('prioritizes the viewed repository and uses cached activity for other repositories', () => {
    const active = repository(iso(syncedAt), now - 7 * day)
    const routine = repository(iso(syncedAt), now - 16 * day)
    const inactive = repository(iso(syncedAt), now - 30 * day)
    expect(repositoryRefreshAt(inactive, 'pack/repo', undefined, now)).toBe(syncedAt + 2 * minute)
    expect(repositoryRefreshAt(active, null, undefined, now)).toBe(syncedAt + 5 * minute)
    expect(repositoryRefreshAt(routine, null, undefined, now)).toBe(syncedAt + 15 * minute)
    expect(repositoryRefreshAt(inactive, null, undefined, now)).toBe(syncedAt + 60 * minute)
    expect(repositoryRefreshAt(repository(iso(syncedAt)), null, undefined, now)).toBe(syncedAt + 15 * minute)
  })

  it('fetches unsynced caches immediately and avoids retrying slow or failed attempts back to back', () => {
    const fresh = repository(null)
    expect(repositoryRefreshAt(fresh, 'pack/repo', undefined, now)).toBe(0)
    expect(repositoryRefreshAt(fresh, 'pack/repo', {
      startedAt: now - 3 * minute,
      finishedAt: now
    }, now)).toBe(now + 30_000)
  })

  it('schedules a one-time early refresh for a legacy repository owner without rushing retries', () => {
    const knownOwner = repository(iso(syncedAt), now - 30 * day)
    const legacy = {
      ...knownOwner,
      repository: {
        ...knownOwner.repository,
        ownerType: undefined
      }
    }

    expect(repositoryRefreshAt(legacy, null, undefined, now)).toBe(0)
    expect(repositoryRefreshAt(legacy, null, {
      startedAt: now,
      finishedAt: now
    }, now)).toBe(now + 60 * minute)

    expect(repositoryRefreshAt(knownOwner, null, undefined, now)).toBe(syncedAt + 60 * minute)
  })

  it('coalesces nearby background deadlines and preserves a shared cycle across staggered completions', () => {
    const first = repository(iso(syncedAt - 11_000))
    const second = repository(iso(syncedAt - 1_000))
    expect(repositoryRefreshAt(first, null, undefined, now)).toBe(repositoryRefreshAt(second, null, undefined, now))
    const startedAt = now - minute
    expect(repositoryRefreshAt(first, null, {
      startedAt,
      finishedAt: now - 45_000
    }, now)).toBe(repositoryRefreshAt(second, null, {
      startedAt,
      finishedAt: now
    }, now))
  })
})
