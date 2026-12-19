import { describe, expect, it } from 'vitest'

import type { PullRequestCheckState } from '@/lib/bindings'

import { summarizePullRequestChecks } from '../pull-request-check-summary'

function checkState(states: string[], status: PullRequestCheckState['status'] = 'ready'): PullRequestCheckState {
  return {
    status,
    headSha: 'head',
    checkedAt: null,
    updatedAt: '2026-12-18T12:00:00Z',
    jobs: states.map(state => ({
      name: state,
      workflow: 'CI',
      state
    }))
  }
}

describe('pull request check summaries', () => {
  it('only uses the passing tone when every reported job passed', () => {
    expect(summarizePullRequestChecks(checkState(['SUCCESS', 'SUCCESS']))).toMatchObject({
      passed: 2,
      total: 2,
      tone: 'success'
    })

    expect(summarizePullRequestChecks(checkState(['SUCCESS', 'SKIPPED', 'NEUTRAL']))).toMatchObject({
      passed: 1,
      total: 3,
      tone: 'neutral'
    })
  })

  it('shows failures ahead of pending checks and preserves each status', () => {
    const summary = summarizePullRequestChecks(checkState(['SUCCESS', 'FAILURE', 'IN_PROGRESS']))
    expect(summary).toMatchObject({
      passed: 1,
      total: 3,
      tone: 'failure'
    })

    expect(summary?.jobs.map(job => job.label)).toEqual(['Failed', 'In progress', 'Passed'])
  })

  it('prioritizes failed jobs and retains the input order within each group', () => {
    const summary = summarizePullRequestChecks(checkState([
      'SUCCESS', 'ACTION_REQUIRED', 'CANCELLED', 'NEUTRAL', 'FAILURE', 'PENDING', 'SKIPPED'
    ]))

    expect(summary?.jobs.map(job => job.state)).toEqual([
      'ACTION_REQUIRED', 'FAILURE', 'CANCELLED', 'PENDING', 'NEUTRAL', 'SKIPPED', 'SUCCESS'
    ])
  })

  it('treats pending, cancelled, and unexpected states as non-passing', () => {
    expect(summarizePullRequestChecks(checkState(['SUCCESS', 'QUEUED']))?.tone).toBe('pending')
    expect(summarizePullRequestChecks(checkState(['SUCCESS', 'CANCELLED', 'EXTERNAL_STATE']))).toMatchObject({
      passed: 1,
      total: 3,
      tone: 'unknown'
    })
  })

  it('hides empty results and marks saved results as stale when a refresh fails', () => {
    expect(summarizePullRequestChecks()).toBeNull()
    expect(summarizePullRequestChecks(checkState([], 'noChecks'))).toBeNull()
    expect(summarizePullRequestChecks(checkState([], 'unavailable'))).toBeNull()
    expect(summarizePullRequestChecks(checkState(['SUCCESS'], 'unavailable'))).toMatchObject({
      passed: 1,
      total: 1,
      stale: true,
      tone: 'stale'
    })
  })
})
