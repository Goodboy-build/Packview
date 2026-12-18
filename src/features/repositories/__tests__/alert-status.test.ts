import { describe, expect, it } from 'vitest'

import { scopedAlertStatuses } from '../alert-status'

describe('scopedAlertStatuses', () => {
  it('marks cached alerts stale after a top-level sync failure without changing the saved timestamp', () => {
    const snapshot = {
      repository: {
        id: 1,
        fullName: 'pack/repo',
        description: null,
        url: 'https://github.com/pack/repo',
        private: false
      },
      alertsStatus: {
        lastSyncedAt: '2026-12-18T19:00:00Z',
        error: null
      }
    }

    expect(scopedAlertStatuses([snapshot], {
      'pack/repo': 'Network offline'
    })).toEqual([{
      lastSyncedAt: snapshot.alertsStatus.lastSyncedAt,
      error: 'Network offline'
    }])

    expect(scopedAlertStatuses([snapshot], {
      'pack/unrelated': 'Network offline'
    })).toEqual([snapshot.alertsStatus])
  })
})
