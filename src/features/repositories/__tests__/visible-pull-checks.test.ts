import { describe, expect, it } from 'vitest'

import type { PullRequestCheckUpdate, RepositorySnapshot } from '@/lib/bindings'

import { createVisiblePullCheckQueue, mergePullRequestChecks, type VisiblePullCheck } from '../visible-pull-checks'

function target(number: number, repo = 'pack/repo', headSha = 'head-1'): VisiblePullCheck {
  return {
    id: `${repo}:${number}`,
    repo,
    repositoryId: 1,
    number,
    headSha,
    updatedAt: '2026-12-18T10:00:00Z'
  }
}

function update(previousHeadSha = 'head-1', headSha = 'head-2', updatedAt = '2026-12-18T12:00:00Z'): PullRequestCheckUpdate {
  return {
    number: 1,
    previousHeadSha,
    checks: {
      headSha,
      status: 'ready',
      checkedAt: updatedAt,
      updatedAt,
      jobs: []
    }
  }
}

describe('visible pull request check queue', () => {
  it('keeps visible queued and in-flight checks loading until their batch settles', () => {
    const queue = createVisiblePullCheckQueue()
    const pulls = Array.from({ length: 21 }, (_, index) => target(index + 1))
    const other = target(1, 'pack/other')
    queue.replace([...pulls, other])
    expect(queue.loadingTargets().size).toBe(22)

    const batch = queue.take(() => false)
    const concurrentBatch = queue.take(repo => repo === 'pack/repo')
    expect(queue.loadingTargets().size).toBe(22)
    queue.finish(batch)
    expect([...queue.loadingTargets().values()]).toEqual([pulls[20], other])
    queue.finish(concurrentBatch)
    expect([...queue.loadingTargets().values()]).toEqual([pulls[20]])
  })

  it('clears loading when rows leave and tracks the replacement head upon re-entry', () => {
    const queue = createVisiblePullCheckQueue()
    const first = target(1)
    const updated = target(1, 'pack/repo', 'external-head')
    queue.replace([first])
    const oldBatch = queue.take(() => false)
    queue.replace([])
    expect(queue.loadingTargets().size).toBe(0)

    queue.replace([updated])
    queue.acknowledge(first, update())
    queue.finish(oldBatch)
    expect([...queue.loadingTargets().values()]).toEqual([updated])

    const newBatch = queue.take(() => false)
    queue.finish(newBatch)
    expect(queue.loadingTargets().size).toBe(0)
    expect(queue.take(() => false)).toEqual([])
  })

  it('only takes the current viewport, batches by repository, and skips repositories already syncing', () => {
    const queue = createVisiblePullCheckQueue()
    queue.replace([target(1), target(2), target(3, 'pack/other')])
    queue.replace([target(2), target(3, 'pack/other')])
    expect(queue.take(repo => repo === 'pack/repo')).toEqual([target(3, 'pack/other')])
    expect(queue.take(() => false)).toEqual([target(2)])
    expect(queue.take(() => false)).toEqual([])
  })

  it('requests again after genuine viewport re-entry, a different head or a manual refresh', () => {
    const queue = createVisiblePullCheckQueue()
    queue.replace([target(1)])
    expect(queue.take(() => false)).toHaveLength(1)
    queue.replace([])
    queue.replace([target(1)])
    expect(queue.take(() => false)).toHaveLength(1)
    queue.replace([target(1, 'pack/repo', 'external-head')])
    expect(queue.take(() => false)).toHaveLength(1)
    queue.invalidate(['pack/repo'])
    expect(queue.take(() => false)).toHaveLength(1)
  })

  it('requests again when repository metadata changes on the same cached head', () => {
    const queue = createVisiblePullCheckQueue()
    queue.replace([target(1)])
    expect(queue.take(() => false)).toHaveLength(1)
    queue.replace([{
      ...target(1),
      updatedAt: '2026-12-18T11:00:00Z'
    }])

    expect(queue.take(() => false)).toHaveLength(1)
  })

  it('does not request again when the live response updates the cached head', () => {
    const queue = createVisiblePullCheckQueue()
    queue.replace([target(1)])
    const [request] = queue.take(() => false)
    queue.acknowledge(request, update())
    queue.replace([target(1)])
    expect(queue.take(() => false)).toEqual([])
    queue.replace([target(1, 'pack/repo', 'head-2')])
    expect(queue.take(() => false)).toEqual([])
  })

  it('revalidates only rows still visible on the normal periodic refresh', () => {
    const queue = createVisiblePullCheckQueue()
    queue.replace([target(1), target(2, 'pack/other')])
    queue.take(() => false)
    queue.take(() => false)
    queue.replace([target(1)])
    queue.invalidate(['pack/repo', 'pack/other'])
    expect(queue.take(() => false)).toEqual([target(1)])
    expect(queue.take(() => false)).toEqual([])
  })

  it('limits each request to at most 20 PRs', () => {
    const queue = createVisiblePullCheckQueue()
    queue.replace(Array.from({ length: 30 }, (_, index) => target(index + 1)))
    expect(queue.take(() => false)).toHaveLength(20)
    expect(queue.take(() => false)).toHaveLength(10)
  })
})

describe('mergePullRequestChecks', () => {
  function snapshot(headSha: string): RepositorySnapshot {
    const status = {
      lastSyncedAt: null,
      error: null
    }

    return {
      repository: {
        id: 1,
        fullName: 'pack/repo',
        description: null,
        url: 'https://github.com/pack/repo',
        private: false
      },
      issues: [],
      pullRequests: [{
        number: 1,
        title: 'Cached PR',
        body: null,
        state: 'open',
        url: 'https://github.com/pack/repo/pull/1',
        author: null,
        labels: [],
        createdAt: '2026-12-18T00:00:00Z',
        updatedAt: '2026-12-18T00:00:00Z',
        closedAt: null,
        mergedAt: null,
        draft: false,
        headSha
      }],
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

  it('updates the known head and rejects outdated results', () => {
    const fresh = mergePullRequestChecks(snapshot('head-1'), [update()])
    expect(fresh.pullRequests[0].headSha).toBe('head-2')
    const replaced = snapshot('unrelated-head')
    expect(mergePullRequestChecks(replaced, [update()])).toBe(replaced)
    expect(mergePullRequestChecks(fresh, [update('head-2', 'head-2', '2026-12-18T10:00:00Z')])).toBe(fresh)
  })
})
