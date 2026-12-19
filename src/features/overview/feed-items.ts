import type { AlertsAvailability, IssueMilestone, Label, PullRequestCheckState, RepositorySnapshot } from '@/lib/bindings'

export type FeedKind = 'issue' | 'pull' | 'release' | 'alert'

export interface FeedItem {
  id: string
  repo: string
  kind: FeedKind
  number: number | null
  pinned?: boolean
  milestone?: IssueMilestone | null
  title: string
  url: string
  body: string | null
  author: string | null
  assignees?: readonly string[]
  authorAvatarUrl?: string | null
  repositoryId?: number
  headSha?: string
  checks?: PullRequestCheckState
  labels: Label[]
  state: string
  createdAt: string
  updatedAt: string
  publishedAt?: string | null
  tag: string | null
  severity: string | null
  commentText?: string
  ecosystem?: string | null
  vulnerableVersionRange?: string | null
  firstPatchedVersion?: string | null
  description?: string | null
  ghsaId?: string | null
  cveId?: string | null
  manifestPath?: string | null
}

function pullState(state: string, draft: boolean) {
  const normalized = state.toLowerCase()
  return draft && normalized === 'open' ? 'draft' : normalized
}

function releaseState(prerelease: boolean) {
  return prerelease ? 'prerelease' : 'published'
}

export function canShowCachedAlerts(availability?: AlertsAvailability) {
  return availability !== 'disabled' && availability !== 'inaccessible'
}

export function collectFeedItems(snapshots: readonly RepositorySnapshot[]): FeedItem[] {
  return snapshots.flatMap(({ repository, issues, pullRequests, releases, alerts, alertsAvailability, comments, pinnedIssueNumbers }) => {
    const repo = repository.fullName
    const pinnedIssues = new Set(pinnedIssueNumbers)
    const commentsByIssue = new Map<number, string[]>()
    for (const comment of comments) {
      const existing = commentsByIssue.get(comment.issueNumber)
      if (existing) {
        existing.push(comment.body)
      } else {
        commentsByIssue.set(comment.issueNumber, [comment.body])
      }
    }

    return [
      ...issues.map((issue): FeedItem => ({
        ...issue,
        id: `${repo}:issue:${issue.number}`,
        repo,
        kind: 'issue',
        repositoryId: repository.id,
        pinned: pinnedIssues.has(issue.number),
        state: issue.state.toLowerCase(),
        commentText: commentsByIssue.get(issue.number)?.join(' '),
        tag: null,
        severity: null
      })),
      ...pullRequests.map((pull): FeedItem => ({
        ...pull,
        id: `${repo}:pull:${pull.number}`,
        repo,
        kind: 'pull',
        repositoryId: repository.id,
        state: pull.mergedAt ? 'merged' : pullState(pull.state, pull.draft),
        tag: null,
        severity: null
      })),
      ...releases.map((release): FeedItem => ({
        ...release,
        id: `${repo}:release:${release.id}`,
        repo,
        kind: 'release',
        number: null,
        title: release.name || release.tagName,
        labels: [],
        state: release.draft ? 'draft' : releaseState(release.prerelease),
        updatedAt: release.publishedAt ?? release.createdAt,
        tag: release.tagName,
        severity: null
      })),
      ...alerts.filter(alert => canShowCachedAlerts(alertsAvailability) && alert.state.toLowerCase() === 'open').map((alert): FeedItem => ({
        ...alert,
        id: `${repo}:alert:${alert.number}`,
        repo,
        kind: 'alert',
        state: alert.state.toLowerCase(),
        severity: alert.severity.toLowerCase(),
        body: null,
        author: null,
        labels: [],
        tag: alert.packageName
      }))
    ]
  }).map(item => ({
    item,
    timestamp: Date.parse(item.updatedAt) || 0
  })).sort((left, right) => right.timestamp - left.timestamp || left.item.id.localeCompare(right.item.id))
    .map(({ item }) => item)
}

export type PersonalFeedMode = 'all' | 'my-work'

export function filterPersonalFeed(items: readonly FeedItem[], mode: PersonalFeedMode, login: string | null | undefined) {
  if (mode === 'all') {
    return items
  }

  if (!login) {
    return []
  }

  const viewer = login.toLowerCase()
  return items.filter(item => (item.kind === 'issue'
    && item.assignees?.some(assignee => assignee.toLowerCase() === viewer))
    || (item.kind === 'pull' && item.author?.toLowerCase() === viewer))
}

export type FeedState = 'all' | 'open' | 'closed'

export function defaultFeedState(kind: FeedKind | 'all'): FeedState {
  return kind === 'issue' || kind === 'pull' ? 'open' : 'all'
}

export const kindNames: Record<FeedKind, string> = {
  issue: 'Issue',
  pull: 'Pull request',
  release: 'Release',
  alert: 'Dependabot alert'
}

function matchesFeedState(item: FeedItem, state: FeedState) {
  if (state === 'all' || (item.kind !== 'issue' && item.kind !== 'pull')) {
    return true
  }

  const isOpen = item.state === 'open' || (item.kind === 'pull' && item.state === 'draft')
  return isOpen === (state === 'open')
}

export function countFeedItems(items: readonly FeedItem[], kind: FeedKind | 'all', state: FeedState) {
  const counts = {
    all: 0,
    issue: 0,
    pull: 0,
    release: 0,
    alert: 0
  }

  for (const item of items) {
    if (matchesFeedState(item, 'open')) {
      counts.all++
    }

    if (matchesFeedState(item, item.kind === kind ? state : defaultFeedState(item.kind))) {
      counts[item.kind]++
    }
  }

  return counts
}

export function searchFeed(items: readonly FeedItem[], query: string, kind: FeedKind | 'all', state: FeedState) {
  const terms = query.toLowerCase().trim().split(/\s+/).filter(Boolean)
  const stateFilter = kind === 'all' ? 'open' : state
  return items.filter(item => {
    if (kind !== 'all' && item.kind !== kind) {
      return false
    }

    if (!matchesFeedState(item, stateFilter)) {
      return false
    }

    if (!terms.length) {
      return true
    }

    const haystack = [
      item.title, item.repo, item.author, item.body, item.tag, item.severity, item.state,
      kindNames[item.kind], item.commentText, item.ecosystem, item.vulnerableVersionRange, item.firstPatchedVersion,
      item.description, item.ghsaId, item.cveId, item.manifestPath, item.number === null ? '' : `#${item.number}`, ...item.labels.map(label => label.name)
    ].join(' ').toLowerCase()

    return terms.every(term => haystack.includes(term))
  })
}

export function splitPinnedIssues(items: readonly FeedItem[]) {
  const pinned: FeedItem[] = []
  const rest: FeedItem[] = []
  for (const item of items) {
    (item.kind === 'issue' && item.pinned ? pinned : rest).push(item)
  }

  return {
    pinned,
    regular: rest
  }
}
