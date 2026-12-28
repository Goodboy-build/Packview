import type {
  AlertsAvailability, Issue, IssueMilestone, Label, PullRequest, PullRequestCheckState, Repository, RepositorySnapshot
} from '@/lib/bindings'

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

export function issueFeedItem(
  { id: repositoryId, fullName: repo }: Repository,
  issue: Issue,
  pinned: boolean,
  commentText?: string
): FeedItem {
  return {
    ...issue,
    id: `${repo}:issue:${issue.number}`,
    repo,
    kind: 'issue',
    repositoryId,
    pinned,
    state: issue.state.toLowerCase(),
    commentText,
    tag: null,
    severity: null
  }
}

export function pullFeedItem({ id: repositoryId, fullName: repo }: Repository, pull: PullRequest): FeedItem {
  return {
    ...pull,
    id: `${repo}:pull:${pull.number}`,
    repo,
    kind: 'pull',
    repositoryId,
    state: pull.mergedAt ? 'merged' : pullState(pull.state, pull.draft),
    tag: null,
    severity: null
  }
}

interface TimedFeedItem {
  item: FeedItem
  timestamp: number
}

// Workspace updates replace snapshots when repository data changes.
const repositoryFeed = new WeakMap<RepositorySnapshot, readonly TimedFeedItem[]>()

function collectRepositoryFeed(snapshot: RepositorySnapshot) {
  const cached = repositoryFeed.get(snapshot)
  if (cached) {
    return cached
  }

  const { repository, issues, pullRequests, releases, alerts, alertsAvailability, comments, pinnedIssueNumbers } = snapshot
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

  const openAlerts = canShowCachedAlerts(alertsAvailability)
    ? alerts.filter(alert => alert.state.toLowerCase() === 'open')
    : []

  const entries = [
    ...issues.map(issue => {
      const commentText = commentsByIssue.get(issue.number)?.join(' ')
      return issueFeedItem(repository, issue, pinnedIssues.has(issue.number), commentText)
    }),
    ...pullRequests.map(pull => pullFeedItem(repository, pull)),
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
    ...openAlerts.map((alert): FeedItem => ({
      ...alert,
      id: `${repo}:alert:${alert.number}`,
      repo,
      kind: 'alert',
      state: 'open',
      severity: alert.severity.toLowerCase(),
      body: null,
      author: null,
      labels: [],
      tag: alert.packageName
    }))
  ].map(item => ({
    item,
    timestamp: Date.parse(item.updatedAt) || 0
  }))

  repositoryFeed.set(snapshot, entries)
  return entries
}

export function collectFeedItems(snapshots: readonly RepositorySnapshot[]): FeedItem[] {
  return snapshots.flatMap(collectRepositoryFeed)
    .sort((left, right) => right.timestamp - left.timestamp || left.item.id.localeCompare(right.item.id))
    .map(({ item }) => item)
}

export type PersonalFeedMode = 'all' | 'my-work'

export function collectFeedFilterOptions(items: readonly FeedItem[], kind: 'issue' | 'pull') {
  const authors = new Map<string, string>()
  const labels = new Map<string, string>()

  for (const item of items) {
    if (item.kind !== kind) {
      continue
    }

    if (item.author) {
      authors.set(item.author.toLowerCase(), item.author)
    }

    for (const { name } of item.labels) {
      labels.set(name.toLowerCase(), name)
    }
  }

  return {
    authors: [...authors.values()].sort((a, b) => a.localeCompare(b)),
    labels: [...labels.values()].sort((a, b) => a.localeCompare(b))
  }
}

export function filterFeedByAuthor(items: readonly FeedItem[], login: string | null) {
  if (login === null) {
    return items
  }

  const normalized = login.toLowerCase()
  return items.filter(item => (item.kind === 'issue' || item.kind === 'pull') && item.author?.toLowerCase() === normalized)
}

export function filterFeedByLabel(items: readonly FeedItem[], name: string | null) {
  if (name === null) {
    return items
  }

  const normalized = name.toLowerCase()
  return items.filter(item => (item.kind === 'issue' || item.kind === 'pull')
    && item.labels.some(label => label.name.toLowerCase() === normalized))
}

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

export function splitFeedStates(items: readonly FeedItem[]) {
  const open: FeedItem[] = []
  const closed: FeedItem[] = []
  for (const item of items) {
    (matchesFeedState(item, 'open') ? open : closed).push(item)
  }

  return {
    open,
    closed
  }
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

function feedSearchPredicate(query: string, kind: FeedKind | 'all', state: FeedState) {
  const terms = query.toLowerCase().trim().split(/\s+/).filter(Boolean)
  const stateFilter = kind === 'all' ? 'open' : state
  return (item: FeedItem) => {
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
  }
}

export function searchFeed(items: readonly FeedItem[], query: string, kind: FeedKind | 'all', state: FeedState) {
  return items.filter(feedSearchPredicate(query, kind, state))
}

export function hasIncompletePersonalActivity(items: readonly FeedItem[], query: string, kind: FeedKind | 'all', state: FeedState) {
  if (kind !== 'all' && kind !== 'issue') {
    return false
  }

  const matchesSearch = feedSearchPredicate(query, kind, state)
  return items.some(item => item.kind === 'issue' && item.assignees === undefined && matchesSearch(item))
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
