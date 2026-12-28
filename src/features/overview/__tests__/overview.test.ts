import { type ComponentProps, createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { type FeedItem, hasIncompletePersonalActivity } from '../feed-items'
import { Overview } from '../overview'
import { supportsPersonalFilter } from '../personal-feed-filter'

function renderOverview(props: Partial<ComponentProps<typeof Overview>> = {}) {
  return renderToStaticMarkup(createElement(Overview, {
    items: [],
    selectedItemId: null,
    labelFilter: null,
    onLabelFilterChange: () => undefined,
    onSelect: () => undefined,
    ...props
  }))
}

describe('overview empty state', () => {
  it('distinguishes a queued first sync from an active first sync', () => {
    const queued = renderOverview({ initialSync: 'queued' })
    const syncing = renderOverview({ initialSync: 'syncing' })
    expect(queued).toContain('First sync queued')
    expect(queued).toContain('Waiting for first sync')
    expect(syncing).toContain('Syncing repository activity')
    expect(syncing).toContain('First sync in progress')
    expect(syncing).not.toContain('Waiting for first sync')
    expect(syncing).not.toContain('No activity in this view')
  })

  it('shows the empty state once the first sync is no longer pending', () => {
    expect(renderOverview()).toContain('No activity in this view')
  })
})

it('explains how to restore repositories to the combined view', () => {
  const markup = renderOverview({ allRepositoriesExcluded: true })
  expect(markup).toContain('No repositories included')
  expect(markup).toContain('Include in Dashboard')
  expect(markup).not.toContain('Search repository activity')
  expect(markup).not.toContain('Personal activity')
})

describe('overview personal filters', () => {
  it('exposes the personal filter menu next to search with Everyone selected by default', () => {
    const markup = renderOverview({ currentLogin: 'octocat' })
    expect(markup).toContain('aria-label="Personal activity: Everyone"')
    expect(markup).toContain('aria-haspopup="menu"')
    expect(markup.indexOf('Search repository activity')).toBeLessThan(markup.indexOf('Personal activity: Everyone'))
  })

  it('preserves access to personal filter sign-in guidance when the login is unknown', () => {
    const markup = renderOverview({ currentLogin: null })
    expect(markup).toContain('aria-label="Personal activity: Everyone"')
  })

  it('keeps only applicable personal filters when changing activity type', () => {
    expect(supportsPersonalFilter('all', 'my-work')).toBe(true)
    expect(supportsPersonalFilter('issue', 'my-work')).toBe(true)
    expect(supportsPersonalFilter('pull', 'my-work')).toBe(true)
    expect(supportsPersonalFilter('release', 'my-work')).toBe(false)
    expect(supportsPersonalFilter('alert', 'all')).toBe(true)
  })

  it('distinguishes unfilled participant details from known empty lists in the current results', () => {
    const pull: FeedItem = {
      id: 'acme/demo:pull:5',
      kind: 'pull',
      number: 5,
      repo: 'acme/demo',
      title: 'Update the docs',
      url: '',
      body: null,
      author: 'octocat',
      labels: [],
      state: 'open',
      createdAt: '2026-12-01T10:00:00Z',
      updatedAt: '2026-12-01T10:00:00Z',
      tag: null,
      severity: null
    }

    expect(hasIncompletePersonalActivity([pull], '', 'all', 'open')).toBe(false)

    const issue: FeedItem = {
      ...pull,
      id: 'acme/demo:issue:5',
      kind: 'issue'
    }

    expect(hasIncompletePersonalActivity([issue, pull], '', 'all', 'open')).toBe(true)
    expect(hasIncompletePersonalActivity([issue, pull], '', 'issue', 'open')).toBe(true)
    expect(hasIncompletePersonalActivity([issue, pull], '', 'pull', 'open')).toBe(false)
    expect(hasIncompletePersonalActivity([issue], 'different title', 'all', 'open')).toBe(false)
    expect(hasIncompletePersonalActivity([issue], '', 'issue', 'closed')).toBe(false)
    expect(hasIncompletePersonalActivity([{
      ...issue,
      assignees: []
    }], '', 'issue', 'open')).toBe(false)

    const closedIssue = {
      ...issue,
      state: 'closed'
    }

    expect(hasIncompletePersonalActivity([closedIssue], 'DOCS #5', 'all', 'all')).toBe(false)
    expect(hasIncompletePersonalActivity([closedIssue], 'DOCS #5', 'issue', 'closed')).toBe(true)
  })
})

describe('All activity dashboard', () => {
  const alertsStatus = [{
    lastSyncedAt: '2026-12-01T10:00:00Z',
    error: null
  }]

  it('shows the dashboard above the feed for a synced scope without activity', () => {
    const markup = renderOverview({ alertsStatus })
    expect(markup).toContain('Repository summary')
    expect(markup.indexOf('Repository summary')).toBeLessThan(markup.indexOf('Activity feed'))
    expect(markup).toContain('No activity in this view')
  })

  it('uses Repository health only in Dashboard scope and includes repositories without activity', () => {
    const markup = renderOverview({
      alertsStatus,
      dashboardRepositories: [{
        id: 1,
        fullName: 'acme/quiet',
        description: null,
        private: false,
        url: 'https://github.com/acme/quiet'
      }]
    })

    expect(markup).toContain('Repository health')
    expect(markup).toContain('acme/quiet')
    expect(markup).toContain('Activity feed')
    expect(markup).not.toContain('Repository summary')
  })

  it('keeps global Repository health hidden when every repository is excluded', () => {
    const markup = renderOverview({
      dashboardRepositories: [],
      allRepositoriesExcluded: true
    })

    expect(markup).toContain('Include in Dashboard')
    expect(markup).not.toContain('Repository health')
  })

  it('keeps the global table mounted with a selected detail', () => {
    const markup = renderOverview({
      alertsStatus,
      dashboardRepositories: [{
        id: 1,
        fullName: 'acme/quiet',
        description: null,
        private: false,
        url: 'https://github.com/acme/quiet'
      }],
      selectedItemId: 'acme/quiet:issue:1'
    })

    expect(markup).toContain('Repository health')
    expect(renderOverview({
      alertsStatus,
      selectedItemId: 'acme/quiet:issue:1'
    })).not.toContain('Repository summary')
  })

  it('gives the first-sync state priority over a dashboard without any rows', () => {
    const markup = renderOverview({
      alertsStatus,
      initialSync: 'syncing'
    })

    expect(markup).not.toContain('Repository summary')
    expect(markup).toContain('Syncing repository activity')
  })
})

const ordinary: FeedItem = {
  id: 'acme/demo:issue:1',
  kind: 'issue',
  number: 1,
  repo: 'acme/demo',
  title: 'Ordinary open issue',
  url: '',
  body: null,
  author: null,
  labels: [],
  state: 'open',
  createdAt: '2026-12-01T10:00:00Z',
  updatedAt: '2026-12-01T10:00:00Z',
  tag: null,
  severity: null
}

it('places matching pins before pagination and keeps linked pull controls outside the issue button', () => {
  const pinned = {
    ...ordinary,
    id: 'acme/demo:issue:150',
    number: 150,
    title: 'Pinned open issue',
    pinned: true
  }

  const closed = {
    ...pinned,
    id: 'acme/demo:issue:151',
    number: 151,
    title: 'Pinned closed issue',
    state: 'closed'
  }

  const markup = renderOverview({
    items: [...Array.from({ length: 100 }, (_, i) => ({
      ...ordinary,
      id: `acme/demo:issue:${i + 1}`,
      number: i + 1
    })), pinned, closed],
    issueLinks: new Map([[pinned.id, [{
      number: 4,
      title: 'Fix the tracked issue',
      url: 'https://github.com/acme/other/pull/4',
      repository: 'acme/other',
      state: 'OPEN',
      draft: false
    }]]]),
    onOpenLinkedPullRequest: async () => {}
  })

  const results = markup.split('aria-label="Activity results"')[1]

  expect(markup.indexOf('Pinned issues')).toBeLessThan(markup.indexOf('Activity feed'))
  expect(markup.match(/data-item-id="acme\/demo:issue:150"/g)).toHaveLength(1)
  expect(markup).not.toContain('Pinned closed issue')
  expect(results).not.toContain('Pinned open issue')
  expect(results.match(/class="pack-feed-row/g)).toHaveLength(100)
  expect(markup).toMatch(/Pinned open issue.*?<\/button><div[^>]*><button[^>]*aria-label="Open linked pull request acme\/other#4"/)

  const cardsOnly = renderOverview({ items: [pinned] })
  expect(cardsOnly).toContain('Pinned issues')
  expect(cardsOnly).not.toContain('No activity in this view')
  expect(cardsOnly).not.toContain('aria-label="Activity results"')
})

it('shows the active label and keeps matching pin and pull label buttons outside the item buttons', () => {
  const markup = renderOverview({
    labelFilter: { name: 'dependencies' },
    items: [{
      ...ordinary,
      pinned: true,
      labels: [{
        name: 'Dependencies',
        color: '008672'
      }]
    }, {
      ...ordinary,
      kind: 'pull',
      id: 'acme/demo:pull:2',
      number: 2,
      title: 'Update the framework',
      labels: [{
        name: 'dependencies',
        color: null
      }]
    }, {
      ...ordinary,
      id: 'acme/demo:issue:3',
      number: 3,
      title: 'Fix dependencies for Windows'
    }, {
      ...ordinary,
      kind: 'release',
      id: 'acme/demo:release:4',
      number: null,
      title: 'Publish an update',
      tag: 'dependencies'
    }]
  })

  expect(markup).toContain('aria-label="Clear label filter: dependencies"')
  expect(markup).toContain('aria-label="All (2)"')
  expect(markup).toContain('aria-label="Releases (1)"')
  expect(markup).not.toContain('Fix dependencies for Windows')
  expect(markup).not.toContain('Publish an update')
  expect(markup).toMatch(/Ordinary open issue.*?<\/button><div[^>]*><button[^>]*aria-label="Filter activity by label Dependencies"/)
  expect(markup).toMatch(/Update the framework.*?<\/button><div[^>]*><button[^>]*aria-label="Filter activity by label dependencies"/)
})
