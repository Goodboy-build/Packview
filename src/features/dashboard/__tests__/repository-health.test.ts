import { describe, expect, it } from 'vitest'

import type { FeedItem } from '@/features/overview/feed-items'
import type { Repository } from '@/lib/bindings'

import { sortRepositoryHealth, summarizeRepositoryHealthDashboard } from '../repository-health'

const now = new Date(2026, 11, 18, 12)
const today = new Date(2026, 11, 18, 8).toISOString()
const oldestDay = new Date(2026, 10, 19, 0).toISOString()
const beforeWindow = new Date(2026, 10, 18, 23, 59).toISOString()
const tomorrow = new Date(2026, 11, 19, 0).toISOString()

function repository(id: number, fullName: string): Repository {
  return {
    id,
    fullName,
    description: null,
    private: false,
    url: 'https://github.com/' + fullName
  }
}

function item(kind: FeedItem['kind'], state: string, overrides: Partial<FeedItem> = {}): FeedItem {
  return {
    id: 'item',
    repo: 'org/repo',
    kind,
    state,
    number: 1,
    title: 'Cached item',
    url: 'https://github.com/org/repo',
    body: null,
    author: null,
    labels: [],
    createdAt: today,
    updatedAt: today,
    tag: null,
    severity: null,
    ...overrides
  }
}

describe('repository health', () => {
  it('only uses included repositories and retains rows with zero activity', () => {
    const included = repository(1, 'Org/Repo')
    const empty = repository(2, 'org/empty')
    const { rows } = summarizeRepositoryHealthDashboard([included, empty], [
      item('issue', 'open'),
      item('issue', 'open', { repo: 'org/excluded' }),
      item('alert', 'open', {
        repo: 'org/excluded',
        severity: 'critical'
      })
    ], now)

    expect(rows.map(row => row.repository)).toEqual([included, empty])
    expect(rows.map(row => row.openIssues)).toEqual([1, 0])
    expect(rows.map(row => row.openAlerts)).toEqual([0, 0])
    expect(rows[1].activity).toEqual(Array<number>(30).fill(0))
    expect(summarizeRepositoryHealthDashboard([], [item('issue', 'open')], now).rows).toEqual([])
  })

  it('counts current work and alert severity independently of the 30-day sparkline', () => {
    const { rows: [row], days, trends } = summarizeRepositoryHealthDashboard([repository(1, 'org/repo')], [
      item('issue', 'open', { createdAt: beforeWindow }),
      item('issue', 'closed', { createdAt: oldestDay }),
      item('pull', 'draft'),
      item('pull', 'open', { createdAt: 'invalid' }),
      item('pull', 'merged'),
      item('release', 'prerelease', { publishedAt: oldestDay }),
      item('release', 'published', { publishedAt: today }),
      item('release', 'published', { publishedAt: beforeWindow }),
      item('release', 'published', { publishedAt: tomorrow }),
      item('release', 'published'),
      item('release', 'draft', { publishedAt: today }),
      item('alert', 'open', { severity: 'MODERATE' }),
      item('alert', 'open', {
        severity: 'custom',
        createdAt: beforeWindow
      }),
      item('alert', 'dismissed', { severity: 'critical' }),
      item('issue', 'open', { repo: 'org/excluded' }),
      item('alert', 'open', { repo: 'org/excluded' })
    ], now)

    expect(row.openIssues).toBe(1)
    expect(row.openPulls).toBe(2)
    expect(row.recentReleases).toBe(2)
    expect(row.openAlerts).toBe(2)
    expect(row.alerts).toEqual({
      critical: 0,
      high: 0,
      medium: 1,
      low: 0,
      unknown: 1
    })

    expect(row.activity).toEqual([2, ...Array<number>(28).fill(0), 4])
    expect(days).toHaveLength(30)
    expect(days[0].toISOString()).toBe(oldestDay)
    expect(trends.issue).toEqual([1, ...Array<number>(29).fill(0)])
    expect(trends.pull).toEqual([...Array<number>(29).fill(0), 2])
    expect(trends.release).toEqual([1, ...Array<number>(28).fill(0), 1])
    expect(trends.alert).toEqual([...Array<number>(29).fill(0), 1])
  })

  it('sorts by severity tiers, issue or PR counts, and repository name without changing the source order', () => {
    const repositories = ['org/repo11', 'org/repo2', 'org/repo3', 'org/repo4'].map((name, id) => repository(id, name))
    const { rows } = summarizeRepositoryHealthDashboard(repositories, [
      item('alert', 'open', {
        repo: 'org/repo11',
        severity: 'high'
      }),
      item('alert', 'open', {
        repo: 'org/repo2',
        severity: 'high'
      }),
      item('alert', 'open', {
        repo: 'org/repo2',
        severity: 'moderate'
      }),
      item('alert', 'open', {
        repo: 'org/repo3',
        severity: 'critical'
      }),
      item('alert', 'open', {
        repo: 'org/repo4',
        severity: 'unknown'
      }),
      item('issue', 'open', { repo: 'org/repo11' }),
      item('pull', 'draft', { repo: 'org/repo4' })
    ], now)

    const names = (ordered = rows) => ordered.map(row => row.repository.fullName)

    expect(names(sortRepositoryHealth(rows, 'severity'))).toEqual(['org/repo3', 'org/repo2', 'org/repo11', 'org/repo4'])
    expect(names(sortRepositoryHealth(rows, 'issues'))).toEqual(['org/repo11', 'org/repo2', 'org/repo3', 'org/repo4'])
    expect(names(sortRepositoryHealth(rows, 'pulls'))).toEqual(['org/repo4', 'org/repo2', 'org/repo3', 'org/repo11'])
    expect(names(sortRepositoryHealth(rows, 'name'))).toEqual(['org/repo2', 'org/repo3', 'org/repo4', 'org/repo11'])
    expect(names(sortRepositoryHealth(rows, 'severity', 'asc'))).toEqual(['org/repo4', 'org/repo11', 'org/repo2', 'org/repo3'])
    expect(names(sortRepositoryHealth(rows, 'issues', 'asc'))).toEqual(['org/repo2', 'org/repo3', 'org/repo4', 'org/repo11'])
    expect(names(sortRepositoryHealth(rows, 'pulls', 'asc'))).toEqual(['org/repo2', 'org/repo3', 'org/repo11', 'org/repo4'])
    expect(names(sortRepositoryHealth(rows, 'name', 'desc'))).toEqual(['org/repo11', 'org/repo4', 'org/repo3', 'org/repo2'])
    expect(names()).toEqual(repositories.map(repo => repo.fullName))
  })
})
