import { describe, expect, it } from 'vitest'

import type { FeedItem } from '@/features/overview/feed-items'

import { summarizeDashboard } from '../dashboard-summary'

const now = new Date(2026, 11, 18, 12)
const today = new Date(2026, 11, 18, 8).toISOString()
const oldestDay = new Date(2026, 10, 19, 0).toISOString()
const beforeWindow = new Date(2026, 10, 18, 23, 59).toISOString()
const tomorrow = new Date(2026, 11, 19, 0).toISOString()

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

describe('summarizeDashboard', () => {
  it('counts creation from the first of 30 local calendar days through today', () => {
    const summary = summarizeDashboard([
      item('issue', 'closed', { createdAt: oldestDay }),
      item('issue', 'open', { createdAt: beforeWindow }),
      item('issue', 'open', { createdAt: tomorrow }),
      item('issue', 'open', { createdAt: 'invalid' }),
      item('pull', 'merged'),
      item('pull', 'open')
    ], now)

    expect(summary.days).toHaveLength(30)
    expect(summary.trends.issue).toEqual([1, ...Array<number>(29).fill(0)])
    expect(summary.trends.pull.at(-1)).toBe(2)
    expect(summary.peak).toBe(2)
    expect(summary.openIssues).toBe(3)
  })

  it('includes drafts in open pull requests and tracks release publication', () => {
    const summary = summarizeDashboard([
      item('pull', 'open', { createdAt: beforeWindow }),
      item('pull', 'draft'),
      item('pull', 'closed'),
      item('pull', 'merged'),
      item('release', 'published', {
        createdAt: beforeWindow,
        publishedAt: today
      }),
      item('release', 'prerelease', { publishedAt: today }),
      item('release', 'draft', { publishedAt: today }),
      item('release', 'published', { publishedAt: null }),
      item('release', 'published', { publishedAt: beforeWindow })
    ], now)

    expect(summary.openPulls).toBe(2)
    expect(summary.trends.pull.at(-1)).toBe(3)
    expect(summary.trends.release).toEqual([...Array<number>(29).fill(0), 2])
  })

  it('groups known and unknown severities for open alerts', () => {
    const summary = summarizeDashboard([
      item('alert', 'open', { severity: 'CRITICAL' }),
      item('alert', 'open', { severity: 'high' }),
      item('alert', 'open', { severity: 'medium' }),
      item('alert', 'open', { severity: 'moderate' }),
      item('alert', 'open', { severity: 'low' }),
      item('alert', 'open', { severity: 'custom' }),
      item('alert', 'open'),
      item('alert', 'dismissed', { severity: 'critical' })
    ], now)

    expect(summary.openAlerts).toBe(7)
    expect(summary.alerts).toEqual({
      critical: 1,
      high: 1,
      medium: 2,
      low: 1,
      unknown: 2
    })
  })

  it('returns zero counts and an empty trend for an empty cache', () => {
    const summary = summarizeDashboard([], now)
    expect([summary.openIssues, summary.openPulls, summary.openAlerts, summary.peak]).toEqual([0, 0, 0, 0])
    expect(Object.values(summary.trends).flat()).toEqual(Array<number>(90).fill(0))
  })
})
