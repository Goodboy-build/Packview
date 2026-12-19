import { describe, expect, it, vi } from 'vitest'

import { latestRepositoryActivityAt } from '../repository-activity'

const emptyActivity = {
  issues: [],
  pullRequests: [],
  releases: [],
  alerts: [],
  comments: []
}

describe('latestRepositoryActivityAt', () => {
  it('uses the latest publication or update timestamp and returns zero for empty caches', () => {
    const createdAt = '2026-12-01T10:00:00Z'
    const publishedAt = '2026-12-05T10:00:00Z'
    const updatedAt = '2026-12-09T10:00:00Z'
    const releases = [{
      id: 1,
      tagName: '1.0',
      name: null,
      body: null,
      url: '',
      author: null,
      createdAt,
      publishedAt,
      draft: false,
      prerelease: false
    }]

    const comments = [{
      id: 1,
      issueNumber: 1,
      body: '',
      url: '',
      author: null,
      createdAt,
      updatedAt
    }]

    expect(latestRepositoryActivityAt(emptyActivity)).toBe(0)
    expect(latestRepositoryActivityAt({
      ...emptyActivity,
      releases
    })).toBe(Date.parse(publishedAt))

    expect(latestRepositoryActivityAt({
      ...emptyActivity,
      releases,
      comments
    })).toBe(Date.parse(updatedAt))
  })

  it('reuses each collection calculation when an activity snapshot is replaced', () => {
    const createdAt = '2026-12-01T10:00:00Z'
    const updatedAt = vi.fn(() => '2026-12-09T10:00:00Z')
    const comments = [{
      id: 1,
      issueNumber: 1,
      body: '',
      url: '',
      author: null,
      createdAt,
      get updatedAt() {
        return updatedAt()
      }
    }]

    const original = {
      ...emptyActivity,
      comments
    }

    expect(latestRepositoryActivityAt(original)).toBe(Date.parse('2026-12-09T10:00:00Z'))
    expect(latestRepositoryActivityAt({ ...original })).toBe(Date.parse('2026-12-09T10:00:00Z'))
    expect(updatedAt).toHaveBeenCalledTimes(1)
  })
})
