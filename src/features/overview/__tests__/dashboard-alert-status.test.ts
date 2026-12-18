import { describe, expect, it } from 'vitest'

import { dashboardAlertStatus, type ScopedAlertStatus } from '../dashboard-alert-status'

const enabled: ScopedAlertStatus = {
  availability: 'enabled',
  lastSyncedAt: '2026-12-01T10:00:00Z',
  error: null
}

const disabled: ScopedAlertStatus = {
  ...enabled,
  availability: 'disabled',
  error: null
}

const inaccessible: ScopedAlertStatus = {
  ...enabled,
  availability: 'inaccessible'
}

const stale: ScopedAlertStatus = {
  ...enabled,
  error: 'Network error'
}

describe('dashboard alert coverage', () => {
  it('ignores disabled repositories when measuring coverage', () => {
    expect(dashboardAlertStatus([disabled])).toBe('disabled')
    expect(dashboardAlertStatus([enabled, disabled])).toBe('available')
    expect(dashboardAlertStatus([stale, disabled])).toBe('stale')
  })

  it('reports denied coverage even when inaccessible repositories have an old cache', () => {
    expect(dashboardAlertStatus([inaccessible, disabled])).toBe('unavailable')
    expect(dashboardAlertStatus([enabled, inaccessible, disabled])).toBe('partial')
  })

  it('retains the last known status for enabled and legacy repositories during an outage', () => {
    expect(dashboardAlertStatus([{
      ...stale,
      availability: undefined
    }])).toBe('stale')

    expect(dashboardAlertStatus([enabled, stale])).toBe('partial')
    expect(dashboardAlertStatus([{
      ...stale,
      lastSyncedAt: null
    }])).toBe('unavailable')
  })
})
