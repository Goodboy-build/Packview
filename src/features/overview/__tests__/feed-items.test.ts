import { describe, expect, it } from 'vitest'

import type { RepositorySnapshot } from '@/lib/bindings'

import {
  collectFeedFilterOptions, collectFeedItems, countFeedItems, defaultFeedState, filterFeedByAuthor, filterFeedByLabel, filterPersonalFeed,
  searchFeed, splitFeedStates
} from '../feed-items'
import { sameActivity } from '../use-activity-items'

const status = {
  error: null,
  lastSyncedAt: null
}

const createdAt = '2026-12-01T10:00:00Z'
const updatedAt = '2026-12-10T10:00:00Z'
const common = {
  number: 12,
  title: 'Retry checkout',
  body: 'Handle payment timeouts',
  url: 'https://github.com/acme/store/issues/12',
  state: 'OPEN',
  author: 'octocat',
  labels: [{
    name: 'bug',
    color: 'd73a4a'
  }],
  closedAt: null,
  createdAt,
  updatedAt
}

const snapshot: RepositorySnapshot = {
  repository: {
    id: 1,
    fullName: 'acme/store',
    description: null,
    private: true,
    url: 'https://github.com/acme/store'
  },
  issues: [common],
  pullRequests: [
    {
      ...common,
      title: 'Use backoff',
      state: 'CLOSED',
      draft: false,
      mergedAt: updatedAt
    },
    {
      ...common,
      number: 13,
      title: 'Improve tests',
      draft: true,
      mergedAt: null
    }
  ],
  releases: [{
    id: 33,
    name: null,
    tagName: 'v1.0.0',
    body: null,
    url: 'https://github.com/acme/store/releases/tag/v1.0.0',
    draft: false,
    prerelease: false,
    author: null,
    publishedAt: null,
    createdAt
  }],
  alerts: [{
    number: 1,
    title: 'Dependency advisory',
    packageName: 'example',
    severity: 'high',
    state: 'open',
    url: 'https://github.com/acme/store/security/dependabot/1',
    createdAt,
    updatedAt,
    ecosystem: 'npm',
    vulnerableVersionRange: '< 2.0.0',
    firstPatchedVersion: '2.0.0',
    description: '## Impact\nSome fictional entries display an incorrect label.',
    ghsaId: null,
    cveId: null,
    manifestPath: 'apps/demo/package.json'
  }],
  comments: [{
    id: 1,
    issueNumber: 12,
    body: 'Reproduced on Safari',
    url: 'https://github.com/acme/store/issues/12#issuecomment-1',
    author: 'octocat',
    createdAt,
    updatedAt
  }],
  issuesStatus: status,
  pullRequestsStatus: status,
  releasesStatus: status,
  alertsStatus: status,
  alertsAvailability: 'unknown',
  commentsStatus: status
}

describe('activity feed', () => {
  it('uses repository and type to distinguish overlapping GitHub numbers', () => {
    const fork = {
      ...snapshot,
      repository: {
        ...snapshot.repository,
        id: 2,
        fullName: 'acme/fork'
      }
    }

    const items = collectFeedItems([snapshot, fork])
    expect(items).toHaveLength(10)
    expect(new Set(items.map(item => item.id)).size).toBe(items.length)
    expect(items.at(-1)?.kind).toBe('release')
  })

  it('reuses unchanged repository rows and sorts the refreshed feed across repositories', () => {
    const fork = {
      ...snapshot,
      repository: {
        ...snapshot.repository,
        id: 2,
        fullName: 'acme/fork'
      },
      issues: [{
        ...common,
        updatedAt: '2026-12-11T10:00:00Z'
      }]
    }

    const before = collectFeedItems([snapshot, fork])
    const after = collectFeedItems([{
      ...snapshot,
      issues: [{
        ...common,
        updatedAt: '2026-12-12T10:00:00Z'
      }],
      pinnedIssueNumbers: [12],
      comments: []
    }, fork])

    expect(after[0]).toMatchObject({
      id: 'acme/store:issue:12',
      pinned: true,
      commentText: undefined
    })

    expect(after[1]).toBe(before[0])
    expect(before.find(item => item.id === after[0].id)).toMatchObject({
      pinned: false,
      commentText: 'Reproduced on Safari'
    })
  })

  it('sorts by absolute update time with stable ID ties and a fallback for invalid dates', () => {
    const issues = [
      {
        ...common,
        number: 39,
        updatedAt: '2026-12-10T11:00:00+01:00'
      },
      {
        ...common,
        number: 33,
        updatedAt: 'invalid'
      },
      {
        ...common,
        number: 35,
        updatedAt: '2026-12-10T09:30:00Z'
      },
      {
        ...common,
        number: 36,
        updatedAt: '2026-12-10T10:00:00Z'
      }
    ]

    const items = collectFeedItems([{
      ...snapshot,
      issues,
      pullRequests: [],
      releases: [],
      alerts: []
    }])

    expect(items.map(item => item.number)).toEqual([36, 39, 35, 33])
  })

  it('matches metadata and cached discussion in a single search', () => {
    const items = collectFeedItems([snapshot])
    expect(searchFeed(items, 'Store SAFARI #12 bug', 'all', 'all').map(item => item.kind)).toEqual(['issue'])
    expect(searchFeed(items, 'V1.0.0', 'release', 'all')).toHaveLength(1)
    expect(searchFeed(items, 'example high', 'alert', 'all')).toHaveLength(1)
  })

  it('matches the complete label name across repositories, regardless of case or color', () => {
    const items = collectFeedItems([{
      ...snapshot,
      issues: [common, {
        ...common,
        number: 13,
        title: 'Bug in checkout',
        labels: [{
          name: 'bug report',
          color: 'd73a4a'
        }]
      }],
      pullRequests: [],
      releases: [{
        ...snapshot.releases[0],
        tagName: 'bug'
      }]
    }, {
      ...snapshot,
      repository: {
        ...snapshot.repository,
        id: 2,
        fullName: 'acme/fork'
      },
      issues: [],
      pullRequests: [{
        ...snapshot.pullRequests[1],
        labels: [{
          name: 'BUG',
          color: null
        }]
      }]
    }])

    const labeled = filterFeedByLabel(items, 'Bug')

    expect(labeled.map(item => item.id)).toEqual(['acme/fork:pull:13', 'acme/store:issue:12'])
    expect(searchFeed(labeled, 'Safari', 'issue', 'open').map(item => item.id)).toEqual(['acme/store:issue:12'])
    expect(searchFeed(filterPersonalFeed(labeled, 'my-work', 'octocat'), '', 'pull', 'open').map(item => item.id))
      .toEqual(['acme/fork:pull:13'])

    expect(searchFeed(labeled, '', 'pull', 'closed')).toEqual([])
    expect(filterFeedByLabel(items, null)).toBe(items)
  })

  it('uses case-insensitive author and label choices from both states of the selected type', () => {
    const items = collectFeedItems([{
      ...snapshot,
      issues: [common, {
        ...common,
        number: 44,
        state: 'CLOSED',
        author: 'OctoCat',
        labels: [{
          name: 'BUG',
          color: null
        }, {
          name: 'documentation',
          color: null
        }]
      }, {
        ...common,
        number: 45,
        author: 'octocat-bot'
      }, {
        ...common,
        number: 46,
        author: null
      }],
      pullRequests: [{
        ...snapshot.pullRequests[0],
        author: 'pull-bot',
        labels: []
      }],
      releases: [{
        ...snapshot.releases[0],
        author: 'octocat'
      }]
    }])

    const options = collectFeedFilterOptions(items, 'issue')
    expect(options.authors.map(author => author.toLowerCase())).toEqual(['octocat', 'octocat-bot'])
    expect(options.labels.map(label => label.toLowerCase())).toEqual(['bug', 'documentation'])
    expect(collectFeedFilterOptions(items, 'pull')).toEqual({
      authors: ['pull-bot'],
      labels: []
    })

    expect(filterFeedByAuthor(items, 'OCTOCAT').map(item => item.number)).toEqual([12, 44])
    expect(filterFeedByAuthor(items, null)).toBe(items)
  })

  it('finds cached advisory text and metadata together', () => {
    const items = collectFeedItems([snapshot])
    expect(searchFeed(items, 'npm label apps/demo/package.json 2.0.0', 'all', 'all').map(item => item.kind))
      .toEqual(['alert'])
  })

  it('keeps searchable cached alerts only for enabled and legacy repositories', () => {
    const snapshots = (['enabled', 'unknown', 'disabled', 'inaccessible'] as const).map(alertsAvailability => ({
      ...snapshot,
      alertsAvailability,
      alertsStatus: {
        error: 'Offline',
        lastSyncedAt: updatedAt
      },
      repository: {
        ...snapshot.repository,
        fullName: `acme/${alertsAvailability}`
      }
    }))

    const items = collectFeedItems(snapshots)
    expect(searchFeed(items, 'dependency advisory', 'all', 'all').map(item => item.repo).sort())
      .toEqual(['acme/enabled', 'acme/unknown'])

    expect(items.filter(item => item.kind === 'alert')).toHaveLength(2)
    expect(snapshots.every(repository => repository.alerts.length === 1)).toBe(true)
  })

  it('shows only open issues, open pull requests, releases and open alerts in All', () => {
    const [mergedPull, draftPull] = snapshot.pullRequests
    const [openAlert] = snapshot.alerts
    const items = collectFeedItems([{
      ...snapshot,
      issues: [common, {
        ...common,
        number: 44,
        title: 'Closed checkout',
        state: 'CLOSED'
      }],
      pullRequests: [
        mergedPull,
        draftPull,
        {
          ...draftPull,
          number: 14,
          title: 'Open checkout',
          draft: false
        },
        {
          ...draftPull,
          number: 15,
          title: 'Closed checkout pull',
          state: 'CLOSED'
        }
      ],
      alerts: [
        openAlert,
        {
          ...openAlert,
          number: 2,
          state: 'fixed'
        },
        {
          ...openAlert,
          number: 3,
          state: 'dismissed'
        }
      ]
    }])

    expect(searchFeed(items, '', 'all', 'all').map(item => item.id).sort()).toEqual([
      'acme/store:alert:1',
      'acme/store:issue:12',
      'acme/store:pull:13',
      'acme/store:pull:14',
      'acme/store:release:33'
    ])

    expect(searchFeed(items, 'closed checkout', 'all', 'all')).toEqual([])
    expect(searchFeed(items, 'closed checkout', 'issue', 'closed').map(item => item.number)).toEqual([44])
    expect(searchFeed(items, 'closed checkout', 'pull', 'closed').map(item => item.number)).toEqual([15])

    expect(countFeedItems(items, 'all', 'all')).toEqual({
      all: 5,
      issue: 1,
      pull: 2,
      release: 1,
      alert: 1
    })

    expect(countFeedItems(items, 'pull', 'all')).toEqual({
      all: 5,
      issue: 1,
      pull: 4,
      release: 1,
      alert: 1
    })
  })

  it('defaults issues and pull requests to open', () => {
    const items = collectFeedItems([{
      ...snapshot,
      issues: [common, {
        ...common,
        number: 44,
        state: 'CLOSED'
      }]
    }])

    expect(searchFeed(items, '', 'issue', defaultFeedState('issue')).map(item => item.number)).toEqual([12])
    expect(searchFeed(items, '', 'issue', 'closed').map(item => item.number)).toEqual([44])
    expect(searchFeed(items, '', 'issue', 'all')).toHaveLength(2)
    expect(searchFeed(items, '', 'pull', defaultFeedState('pull')).map(item => item.state)).toEqual(['draft'])
    expect(searchFeed(items, '', 'pull', 'all')).toHaveLength(2)
  })

  it('includes drafts in open pull requests and merged pull requests in closed', () => {
    const items = collectFeedItems([snapshot])
    expect(searchFeed(items, '', 'issue', 'open')).toHaveLength(1)
    expect(searchFeed(items, '', 'issue', 'closed')).toHaveLength(0)
    expect(searchFeed(items, '', 'pull', 'open').map(item => item.state)).toEqual(['draft'])
    expect(searchFeed(items, '', 'pull', 'closed').map(item => item.state)).toEqual(['merged'])

    const pulls = splitFeedStates(searchFeed(items, '', 'pull', 'all'))
    expect(pulls.open.map(item => item.state)).toEqual(['draft'])
    expect(pulls.closed.map(item => item.state)).toEqual(['merged'])
  })

  it('counts pins alongside regular matches by state after applying the other filters', () => {
    const assigned = {
      ...common,
      assignees: ['hubot']
    }

    const items = collectFeedItems([{
      ...snapshot,
      pinnedIssueNumbers: [12],
      issues: [assigned, {
        ...assigned,
        number: 40,
        author: 'OCTOCAT',
        state: 'CLOSED'
      }, {
        ...assigned,
        number: 41,
        author: 'other-user'
      }, {
        ...assigned,
        number: 42,
        labels: []
      }, {
        ...assigned,
        number: 43,
        title: 'Update the framework'
      }, {
        ...common,
        number: 44,
        assignees: ['other-user']
      }, {
        ...assigned,
        number: 45
      }]
    }])

    const authored = filterFeedByAuthor(items, 'octocat')
    const labeled = filterFeedByLabel(authored, 'BUG')
    const myWork = filterPersonalFeed(labeled, 'my-work', 'hubot')
    const matches = searchFeed(myWork, 'Retry', 'issue', 'all')
    const { open, closed } = splitFeedStates(matches)
    expect(countFeedItems(matches, 'issue', 'open').issue).toBe(2)
    expect(countFeedItems(matches, 'issue', 'closed').issue).toBe(1)
    expect(open.map(item => item.number)).toEqual([12, 45])
    expect(open[0].pinned).toBe(true)
    expect(closed.map(item => item.number)).toEqual([40])
  })
})

describe('personal activity feed', () => {
  it('limits My work to assigned issues and authored PRs, with normal search and state filters', () => {
    const issues = [
      {
        ...common,
        assignees: ['OcToCaT'],
        author: 'another-user'
      },
      {
        ...common,
        number: 42,
        assignees: ['octocat-team']
      },
      {
        ...common,
        number: 43
      },
      {
        ...common,
        number: 45,
        state: 'CLOSED',
        assignees: ['octocat']
      }
    ]

    const pullRequests = [
      ...snapshot.pullRequests,
      {
        ...snapshot.pullRequests[1],
        number: 44,
        author: 'octocat-team',
        assignees: ['octocat'],
        requestedReviewers: ['octocat'],
        reviewersVersion: updatedAt
      }
    ]

    const releases = snapshot.releases.map(release => ({
      ...release,
      author: 'octocat'
    }))

    const items = collectFeedItems([{
      ...snapshot,
      issues,
      pullRequests,
      releases
    }])

    const myWork = filterPersonalFeed(items, 'my-work', 'OCTOCAT')
    expect(myWork.map(item => item.id)).toEqual([
      'acme/store:issue:12', 'acme/store:issue:45', 'acme/store:pull:12', 'acme/store:pull:13'
    ])

    expect(searchFeed(myWork, 'Improve tests', 'pull', 'open').map(item => item.number)).toEqual([13])
    expect(searchFeed(myWork, '', 'issue', 'closed').map(item => item.number)).toEqual([45])
    expect(searchFeed(myWork, '', 'pull', 'closed').map(item => item.number)).toEqual([12])
    expect(filterPersonalFeed(items, 'my-work', null)).toEqual([])
  })

  it('returns the original feed for Everyone without a login', () => {
    const items = collectFeedItems([snapshot])
    expect(filterPersonalFeed(items, 'all', null)).toBe(items)
  })
})

it('recognizes pin-only snapshot updates without remapping identical pin sets', () => {
  const prior = {
    ...snapshot,
    pinnedIssueNumbers: [12, 14]
  }

  expect(sameActivity(prior, {
    ...prior,
    pinnedIssueNumbers: [14, 12]
  })).toBe(true)

  expect(sameActivity(prior, {
    ...prior,
    pinnedIssueNumbers: [12, 15]
  })).toBe(false)

  expect(sameActivity(prior, {
    ...prior,
    pinnedIssueNumbers: []
  })).toBe(false)

  expect(sameActivity(snapshot, {
    ...snapshot,
    pinnedIssueNumbers: []
  })).toBe(true)
})
