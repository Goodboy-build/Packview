import { type ComponentProps,createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import type { FeedItem } from '@/features/overview/feed-items'
import type { Repository } from '@/lib/bindings'

import { RepositoryHealthDashboard } from '../repository-health-dashboard'

const repositories: Repository[] = [
  {
    id: 1,
    fullName: 'team/core',
    description: null,
    url: '',
    private: true
  },
  {
    id: 2,
    fullName: 'team/docs',
    description: null,
    url: '',
    private: false
  }
]

function item(repo: string, kind: 'issue' | 'alert'): FeedItem {
  const now = new Date().toISOString()
  return {
    id: repo + kind,
    repo,
    kind,
    number: 1,
    title: 'Test item',
    url: '',
    body: null,
    author: null,
    labels: [],
    state: 'open',
    createdAt: now,
    updatedAt: now,
    tag: null,
    severity: kind === 'alert' ? 'high' : null
  }
}

function renderDashboard(props: Partial<ComponentProps<typeof RepositoryHealthDashboard>> = {}) {
  return renderToStaticMarkup(createElement(RepositoryHealthDashboard, {
    repositories,
    items: [],
    activity: [],
    onSelect: () => undefined,
    onNavigate: () => undefined,
    ...props
  }))
}

describe('Repository health dashboard', () => {
  it('lists included repositories with no activity and excludes other repositories', () => {
    const markup = renderDashboard({ items: [item('external/repo', 'alert')] })
    expect(markup).toContain('aria-label="team/core"')
    expect(markup).toContain('aria-label="team/docs"')
    expect(markup).not.toContain('external/repo')
    expect(markup).toContain('aria-label="Sort repositories"')
    expect(markup).toContain('aria-haspopup="menu"')
    expect(markup).toContain('Highest severity')
    expect(markup).not.toContain('<select')
    expect(markup).toContain('scope="row"')
    expect(markup).toContain('scope="col"')
    expect(markup).toContain('title="Open all releases"')
    expect(markup).toContain('Opens all releases')
    expect(markup).toContain('<title>0 activity items in the last 30 days</title>')
  })

  it('describes the four tile trends and exposes sortable column buttons', () => {
    const markup = renderDashboard({ items: [item('team/core', 'issue'), item('team/core', 'alert')] })
    expect(markup).toContain('<title>Issues created in the last 30 days · 1</title>')
    expect(markup).toContain('<title>Pull requests created in the last 30 days · 0</title>')
    expect(markup).toContain('<title>Releases published in the last 30 days · 0</title>')
    expect(markup).toContain('<title>Currently open alerts detected in the last 30 days · 1</title>')
    expect(markup).toContain('aria-sort="descending"')
    expect(markup).toContain('aria-label="Open issues"')
    expect(markup).toContain('aria-label="Open PRs"')
    expect(markup).toContain('aria-label="Top alerts"')
  })

  it('keeps sortable column headings separate from the keyboard-focusable repository rows', () => {
    const markup = renderDashboard()
    const table = markup.match(/<table\b[^>]*>.*?<\/table>/s)?.[0] ?? ''
    const headings = table.match(/<thead\b[^>]*>.*?<\/thead>/s)?.[0] ?? ''
    const rows = table.match(/<tbody\b[^>]*>.*?<\/tbody>/s)?.[0] ?? ''

    expect(table).toContain('aria-labelledby="repository-comparison-title"')
    expect(headings).toContain('role="rowgroup"')
    expect(headings).toContain('role="columnheader"')
    expect(headings).toContain('scope="col"')
    expect(headings).toContain('aria-sort="descending"')
    for (const label of ['Open issues', 'Open PRs', 'Top alerts']) {
      expect(headings).toMatch(new RegExp(`<button[^>]*aria-label="${label}"`))
    }

    expect(rows).toContain('role="rowgroup"')
    expect(rows).toContain('aria-label="Repository comparison rows"')
    expect(rows).toContain('role="rowheader"')
    expect(rows).toMatch(/^<tbody\b[^>]*tabindex="0"/)
    expect(rows).toMatch(/<th[^>]*scope="row"[^>]*><button[^>]*aria-label="team\/core"/)
    expect(rows).not.toContain('aria-sort')
  })

  it('distinguishes partial or disabled alert coverage from a known zero', () => {
    const markup = renderDashboard({
      items: [item('team/docs', 'alert')],
      alertsStatus: [
        {
          availability: 'enabled',
          lastSyncedAt: new Date().toISOString(),
          error: null
        },
        {
          availability: 'inaccessible',
          lastSyncedAt: null,
          error: null
        }
      ]
    })

    expect(markup).toContain('Partial coverage')
    expect(markup).toContain('Unavailable')
    expect(markup).not.toContain('1 high')

    const disabled = renderDashboard({
      alertsStatus: repositories.map(() => ({
        availability: 'disabled',
        lastSyncedAt: null,
        error: null
      }))
    })

    expect(disabled).toContain('Disabled')
    expect(disabled).toContain('<strong>—</strong>')
    expect(disabled).not.toContain('Currently open alerts detected')
  })
})
