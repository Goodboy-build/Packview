import { describe, expect, it } from 'vitest'

import type { RepositorySnapshot } from '@/lib/bindings'

import { getInitialSync } from '../initial-sync'

function snapshot(fullName: string, lastSyncedAt: string | null): RepositorySnapshot {
  const status = {
    lastSyncedAt,
    error: null
  }

  return {
    repository: {
      id: 1,
      fullName,
      description: null,
      url: `https://github.com/${fullName}`,
      private: false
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
    alertsAvailability: 'unknown',
    commentsStatus: status
  }
}

describe('getInitialSync', () => {
  const onceSynced = snapshot('owner/empty', '2026-12-18T19:00:00Z')
  const newRepo = snapshot('owner/new', null)

  it('finds a first sync even when a sibling repository already has an empty cached result', () => {
    expect(getInitialSync([onceSynced, newRepo], ['owner/empty'], ['owner/new'])).toBe('queued')
    expect(getInitialSync([onceSynced, newRepo], ['owner/new'], [])).toBe('syncing')
  })

  it('ignores background refreshes of repos that have already synced', () => {
    expect(getInitialSync([onceSynced, newRepo], ['owner/empty'], [])).toBeNull()
  })
})
