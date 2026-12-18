import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import type { RepositorySnapshot } from '@/lib/bindings'

import { RepositoryPickerGroup } from '../repository-picker-group'
import { WorkspaceSidebar } from '../workspace-sidebar'

const status = {
  lastSyncedAt: null,
  error: null
}

const snapshot: RepositorySnapshot = {
  repository: {
    id: 1,
    fullName: 'Northstar/Desktop',
    description: 'Repository description',
    url: 'https://github.com/Northstar/Desktop',
    private: false
  },
  issues: [],
  pullRequests: [],
  releases: [],
  alerts: [{
    number: 123,
    title: 'Cached alert',
    packageName: 'example',
    ecosystem: null,
    vulnerableVersionRange: null,
    firstPatchedVersion: null,
    description: null,
    ghsaId: null,
    cveId: null,
    manifestPath: null,
    severity: 'high',
    state: 'open',
    url: 'https://github.com/Northstar/Desktop/security/dependabot/123',
    createdAt: '2026-12-01T10:00:00Z',
    updatedAt: '2026-12-01T10:00:00Z'
  }],
  comments: [],
  issuesStatus: status,
  pullRequestsStatus: status,
  releasesStatus: status,
  alertsStatus: status,
  alertsAvailability: 'unknown',
  commentsStatus: status
}

function renderSidebar(repository: RepositorySnapshot, repositories = [repository], active: string | null = repository.repository.fullName) {
  return renderToStaticMarkup(createElement(WorkspaceSidebar, {
    repositories,
    active,
    cliVersion: '2.82.1',
    syncing: [],
    excludedRepositories: ['Northstar/Desktop'],
    onSelect: () => {},
    onAdd: () => {},
    onSetRepositoryExcluded: () => {},
    onSyncRepository: () => {},
    onOpenRepository: () => {},
    onRemoveRepository: () => {}
  }))
}

describe('repository rows', () => {
  it('labels the global page Dashboard and exposes its selected state', () => {
    const markup = renderSidebar(snapshot, [snapshot], null)
    expect(markup).toContain('aria-current="page" aria-label="Dashboard"')
    expect(markup).toContain('>Dashboard</span>')
  })

  it('keeps an excluded mixed-case repository selectable and exposes a separate actions menu', () => {
    const markup = renderSidebar(snapshot)

    expect(markup).toContain('aria-current="page" aria-label="Northstar/Desktop, Last activity')
    expect(markup).toContain('excluded from Dashboard, 1 open Dependabot alert"')
    expect(markup).toContain('aria-label="Actions for Northstar/Desktop"')
    expect(markup).toContain('aria-haspopup="menu"')
    expect(markup).not.toContain('Repository description')
  })

  it.each([82, 1234])('renders the %i badge inside the repository actions trigger', count => {
    const markup = renderSidebar({
      ...snapshot,
      alerts: Array.from({ length: count }, () => snapshot.alerts[0])
    })

    expect(markup).toContain(`${count} open Dependabot alerts`)
    const actions = markup.split('aria-label="Actions for Northstar/Desktop"')[1].split('</button>')[0]
    expect(actions).toContain(`>${count}</span>`)
  })

  it.each(['disabled', 'inaccessible'] as const)('omits cached alert counts when access is %s', alertsAvailability => {
    const markup = renderSidebar({
      ...snapshot,
      alertsAvailability
    })

    expect(markup).not.toContain('open Dependabot alert')
  })

  it('shows the top three by activity in an owner group and keeps a hidden selection discoverable', () => {
    const now = Date.now()
    const makeRepository = (name: string, daysAgo: number): RepositorySnapshot => {
      const updatedAt = new Date(now - daysAgo * 86_400_000).toISOString()
      return {
        ...snapshot,
        repository: {
          ...snapshot.repository,
          fullName: `Northstar/${name}`
        },
        alerts: [{
          ...snapshot.alerts[0],
          createdAt: updatedAt,
          updatedAt
        }]
      }
    }

    const older = makeRepository('Older', 20)
    const markup = renderSidebar(older, [
      makeRepository('Repo11', 2),
      older,
      makeRepository('Fresh', 0),
      makeRepository('Repo2', 2)
    ])

    const names = ['Northstar/Fresh', 'Northstar/Repo2', 'Northstar/Repo11']
    expect(names.map(name => markup.indexOf(`aria-label="${name}, Last activity`))).toEqual(
      names.map(name => markup.indexOf(`aria-label="${name}, Last activity`)).sort((a, b) => a - b)
    )

    expect(markup).toContain('Show 1 more repository for Northstar')
    expect(markup).toContain('current repository Northstar/Older')
    expect(markup).not.toContain('Actions for Northstar/Older')
    expect(markup).toContain('text-(--live)')
    expect(markup).toContain('text-sky-400')
  })

  it('lists repository names without descriptions in the picker', () => {
    const markup = renderToStaticMarkup(createElement(RepositoryPickerGroup, {
      owner: 'Northstar',
      repositories: [snapshot.repository],
      initiallyOpen: true,
      busy: false,
      tracked: new Set<string>(),
      onAdd: () => {}
    }))

    expect(markup).toContain('>Desktop</span>')
    expect(markup).not.toContain('Repository description')
  })
})
