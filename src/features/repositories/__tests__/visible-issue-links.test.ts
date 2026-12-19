import { describe, expect, it, vi } from 'vitest'

import type { VisibleIssueMetadata } from '../visible-issue-metadata'
import type { IssueLinkPatch, RepositorySnapshot } from '@/lib/bindings'

import { createVisibleIssueLinks } from '../use-visible-issue-links'

const repository = (name: string, id: number) => ({
  fullName: name,
  id
})

const repositories = [
  { repository: repository('acme/alpha', 1) },
  { repository: repository('acme/beta', 2) }
] as RepositorySnapshot[]

function target(repo: string, repositoryId: number, number: number): VisibleIssueMetadata {
  return {
    id: `${repo}:issue:${number}`,
    repo,
    repositoryId,
    number
  }
}

function patch(number: number, checkedAt: string | null, linkedPullRequests: IssueLinkPatch['linkedPullRequests']): IssueLinkPatch {
  return {
    number,
    checkedAt,
    linkedPullRequests,
    unavailable: false
  }
}

describe('visible issue links', () => {
  it('loads other cached batches while the first repository refresh is blocked', async () => {
    const read = vi.fn(async (repo: string, numbers: number[]) =>
      numbers.map(number => patch(number, repo === 'acme/alpha' ? null : '2026-01-01T00:00:00Z', [])))

    let finishRefresh: (patch: IssueLinkPatch[]) => void
    const refresh = vi.fn(() => new Promise<IssueLinkPatch[]>(resolve => {
      finishRefresh = resolve
    }))

    const store = createVisibleIssueLinks(read, refresh, () => true, () => Date.parse('2026-01-01T00:00:01Z'))

    store.retainRepositories(repositories)
    store.setVisible([target('acme/alpha', 1, 21)])
    await vi.waitFor(() => expect(refresh).toHaveBeenCalledTimes(1))
    store.setVisible([target('acme/beta', 2, 22)])
    await vi.waitFor(() => expect(store.snapshot().get('acme/beta:issue:22')).toEqual([]))
    expect(refresh).toHaveBeenCalledTimes(1)
    finishRefresh!([])
  })

  it('batches at most 40 issue numbers for each native command', async () => {
    const read = vi.fn(async (_repo: string, numbers: number[]) => numbers.map(number => patch(number, null, null)))
    const refresh = vi.fn(async () => [])
    const store = createVisibleIssueLinks(read, refresh, () => false)
    store.retainRepositories(repositories)
    store.setVisible(Array.from({ length: 41 }, (_, index) => target('acme/alpha', 1, index + 1)))

    await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(2))
    expect(read.mock.calls.map(([, numbers]) => numbers.length)).toEqual([40, 1])
    expect(refresh).not.toHaveBeenCalled()
  })

  it('publishes a confirmed removal from detail and retains it across a failed refresh', async () => {
    const read = vi.fn(async () => [patch(21, null, null)])
    const refresh = vi.fn(async () => {
      throw new Error('offline')
    })

    const store = createVisibleIssueLinks(read, refresh, () => true)
    const issue = target('acme/alpha', 1, 21)

    store.retainRepositories(repositories)
    store.setVisible([issue])
    store.publishDetails(issue, patch(21, '2026-01-01T00:00:00Z', []))
    await vi.waitFor(() => expect(refresh).toHaveBeenCalledTimes(1))
    expect(store.snapshot().get(issue.id)).toEqual([])
    store.retainRepositories([])
    expect(store.snapshot().has(issue.id)).toBe(false)
  })
})
