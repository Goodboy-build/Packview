import { describe, expect, it } from 'vitest'

import type { RepositorySnapshot } from '@/lib/bindings'

import { findLinkedConversation, linkedConversationItem } from '../linked-conversation'

function snapshot(fullName: string, id: number): RepositorySnapshot {
  const status = {
    error: null,
    lastSyncedAt: null
  }

  return {
    repository: {
      id,
      fullName,
      description: null,
      url: `https://github.com/${fullName}`,
      private: false
    },
    issues: [],
    pullRequests: [{
      number: 7,
      title: 'Cached change',
      body: null,
      author: null,
      url: `https://github.com/${fullName}/pull/7`,
      state: 'closed',
      draft: false,
      labels: [],
      createdAt: '2026-01-01',
      updatedAt: '2026-01-02',
      closedAt: '2026-01-02',
      mergedAt: '2026-01-02'
    }],
    comments: [],
    releases: [],
    alerts: [],
    alertsAvailability: 'unknown',
    issuesStatus: status,
    pullRequestsStatus: status,
    commentsStatus: status,
    releasesStatus: status,
    alertsStatus: status
  }
}

describe('linked conversation navigation', () => {
  it('resolves a case-insensitive tracked target independently of the visible repository', () => {
    const repositories = [snapshot('Acme/Current', 1), snapshot('Acme/Secondary', 2)]
    const target = findLinkedConversation('https://github.com/acme/secondary/pull/7', repositories)

    expect(target).toMatchObject({
      repo: 'Acme/Secondary',
      repositoryId: 2,
      kind: 'pull',
      number: 7
    })

    expect(linkedConversationItem(target!, repositories)).toMatchObject({
      repositoryId: 2,
      state: 'merged',
      title: 'Cached change'
    })

    expect(linkedConversationItem(target!, [snapshot('Acme/Secondary', 3)])).toBeUndefined()
  })

  it('recognizes a tracked item before it is cached so the UI can show a placeholder', () => {
    const repositories = [snapshot('Acme/Current', 1)]
    const target = findLinkedConversation('https://github.com/Acme/Current/pull/42', repositories)

    expect(target?.number).toBe(42)
    expect(linkedConversationItem(target!, repositories)).toBeUndefined()
  })

  it('resolves a shorthand reference to the cached pull request even when its fallback is an issue URL', () => {
    const repositories = [snapshot('Acme/Current', 1)]
    const href = 'https://github.com/acme/current/issues/7'
    const target = findLinkedConversation(href, repositories, {
      repo: 'acme/current',
      number: 7
    })

    expect(target).toMatchObject({
      kind: 'pull',
      number: 7
    })

    expect(findLinkedConversation(href, repositories)).toEqual(target)

    expect(findLinkedConversation(href, repositories, {
      repo: 'acme/current',
      number: 8
    })).toBeUndefined()
  })

  it.each([
    'https://github.com/acme/current/pull/7/files',
    'https://github.com/acme/current/pull/7#issuecomment-1',
    'https://github.com/acme/current/pull/7/commits?foo=bar',
    'https://github.com/acme/current/pull/7/checks/'
  ])('recognizes the conversation behind %s', url => {
    expect(findLinkedConversation(url, [snapshot('Acme/Current', 1)])?.number).toBe(7)
  })

  it.each([
    'https://github.com/another/repo/pull/7',
    'https://github.com/acme/current/issues/7/files',
    'https://github.com/acme/current/pull/7/unknown',
    'https://github.com/acme/current/pull/9007199254740993',
    'https://github.com.example.com/acme/current/pull/7',
    'https://person@github.com/acme/current/pull/7'
  ])('does not intercept %s', url => {
    expect(findLinkedConversation(url, [snapshot('Acme/Current', 1)])).toBeUndefined()
  })
})
