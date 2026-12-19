import { describe, expect, it } from 'vitest'

import { nextRepositoryRefreshWave, type RefreshRequest } from '../repository-refresh'

function pendingRepositories(count: number, batchable = true) {
  return new Map<string, RefreshRequest>(Array.from({ length: count }, (_, index) => [`owner/repo-${index}`, {
    startedAt: 0,
    batchable
  }]))
}

describe('nextRepositoryRefreshWave', () => {
  it('prepares a bounded incremental wave only when a worker has capacity', () => {
    const pending = pendingRepositories(30)
    const active = new Set(['owner/first', 'owner/second'])
    const locked = new Set(active)
    expect(nextRepositoryRefreshWave(pending, active, locked, 0)).toEqual({
      dispatch: [],
      prepare: []
    })

    active.delete('owner/first')
    const wave = nextRepositoryRefreshWave(pending, active, locked, 0)
    expect(wave.dispatch).toEqual(['owner/repo-0'])
    expect(wave.prepare).toEqual([...pending.keys()].slice(0, 10))
  })

  it('reuses upcoming preparations and refreshes expired hints on demand', () => {
    const pending = pendingRepositories(12)
    const busy = new Set(['owner/unrelated'])
    const wave = nextRepositoryRefreshWave(pending, busy, busy, 0, 'owner/repo-11')
    const preparation = {
      startedAt: 0,
      ready: Promise.resolve()
    }

    expect(wave.dispatch).toEqual(['owner/repo-11'])
    expect(wave.prepare[0]).toBe('owner/repo-11')
    for (const name of wave.prepare) {
      pending.get(name)!.preparation = preparation
    }

    pending.delete('owner/repo-11')
    expect(nextRepositoryRefreshWave(pending, busy, busy, 1_000)).toEqual({
      dispatch: ['owner/repo-0'],
      prepare: []
    })

    expect(nextRepositoryRefreshWave(pending, busy, busy, 60_000).prepare[0]).toBe('owner/repo-0')
  })

  it('prepares initial downloads only when dispatching, with the viewed repo first', () => {
    const pending = pendingRepositories(30, false)
    const active = new Set<string>()
    const locked = new Set(['owner/repo-0'])
    expect(nextRepositoryRefreshWave(pending, active, locked, 0, 'owner/repo-3')).toEqual({
      dispatch: ['owner/repo-3', 'owner/repo-1'],
      prepare: ['owner/repo-3', 'owner/repo-1']
    })
  })
})
