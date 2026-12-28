import { expect, it } from 'vitest'

import type { PullMergeOptions, PullRequestCheckState } from '@/lib/bindings'

import { mergeBlockedReason } from '../pull-merge-button'

const options: PullMergeOptions = {
  title: 'Update the app',
  baseBranch: 'main',
  headSha: 'current',
  login: 'octocat',
  methods: ['merge'],
  defaultMethod: 'merge',
  blockedReason: null
}

const checks: PullRequestCheckState = {
  headSha: 'current',
  status: 'ready',
  checkedAt: null,
  updatedAt: '2026-03-08T10:00:00Z',
  jobs: [{
    name: 'Build',
    state: 'SUCCESS',
    workflow: null
  }]
}

it('blocks merge confirmation for displayed checks from an old or unknown commit', () => {
  for (const headSha of ['previous', null]) {
    expect(mergeBlockedReason(options, {
      ...checks,
      headSha
    })).toContain('sync the repository')
  }

  expect(mergeBlockedReason(options, {
    ...checks,
    headSha: 'previous',
    status: 'unavailable'
  })).toContain('sync the repository')
})

it('keeps GitHub merge rules when checks match or no CI results are displayed', () => {
  expect(mergeBlockedReason(options, checks)).toBeNull()
  expect(mergeBlockedReason(options)).toBeNull()
  expect(mergeBlockedReason(options, {
    ...checks,
    headSha: null,
    status: 'noChecks',
    jobs: []
  })).toBeNull()

  expect(mergeBlockedReason({
    ...options,
    blockedReason: 'Merge queue required'
  }, checks)).toBe('Merge queue required')
})
