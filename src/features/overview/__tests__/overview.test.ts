import { type ComponentProps,createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { Overview } from '../overview'

function renderOverview(props: Partial<ComponentProps<typeof Overview>> = {}) {
  return renderToStaticMarkup(createElement(Overview, {
    items: [],
    selectedItemId: null,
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
  expect(markup).toContain('Include in All repositories')
  expect(markup).not.toContain('Search repository activity')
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

  it('gives the first-sync state priority over a dashboard without any rows', () => {
    const markup = renderOverview({
      alertsStatus,
      initialSync: 'syncing'
    })

    expect(markup).not.toContain('Repository summary')
    expect(markup).toContain('Syncing repository activity')
  })
})
