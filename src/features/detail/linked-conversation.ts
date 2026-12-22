import type { FeedItem } from '@/features/overview/feed-items'
import type { RepositorySnapshot } from '@/lib/bindings'

import { issueFeedItem, pullFeedItem } from '@/features/overview/feed-items'

export interface ConversationReference {
  repo: string
  number: number
}

export interface LinkedConversation extends ConversationReference {
  repositoryId: number
  kind: 'issue' | 'pull'
}

export function findLinkedConversation(
  href: string,
  repositories: readonly RepositorySnapshot[],
  reference?: ConversationReference
): LinkedConversation | undefined {
  const urlTarget = reference ? undefined : githubConversation(href)
  const destination = reference ?? urlTarget
  if (!destination) {
    return
  }

  const snapshot = repositories.find(entry =>
    entry.repository.fullName.toLowerCase() === destination.repo.toLowerCase())

  if (!snapshot) {
    return
  }

  const { number } = destination
  const kind = urlTarget?.kind === 'pull'
    ? 'pull'
    : cachedKind(snapshot, number) ?? urlTarget?.kind

  if (kind) {
    return {
      repositoryId: snapshot.repository.id,
      repo: snapshot.repository.fullName,
      kind,
      number
    }
  }
}

function cachedKind(snapshot: RepositorySnapshot, number: number): LinkedConversation['kind'] | undefined {
  if (snapshot.issues.some(issue => issue.number === number)) {
    return 'issue'
  }

  if (snapshot.pullRequests.some(pull => pull.number === number)) {
    return 'pull'
  }
}

function githubConversation(href: string): Omit<LinkedConversation, 'repositoryId'> | undefined {
  if (/[\\\p{Cc}]/u.test(href)) {
    return
  }

  const match = /^https:\/\/github\.com(?::443)?\/([a-z0-9-]+\/[a-z0-9_.-]+)\/(issues|pull)\/([1-9]\d*)(\/(?:files|commits|checks))?\/?(?:[?#].*)?$/i.exec(href)
  if (!match) {
    return
  }

  const [, repo, pathKind, id, pullTab] = match
  const number = Number(id)
  const kind = pathKind.toLowerCase() === 'issues' ? 'issue' : 'pull'
  if (!Number.isSafeInteger(number) || (kind === 'issue' && pullTab)) {
    return
  }

  return {
    repo,
    kind,
    number
  }
}

export function linkedConversationItem(
  target: LinkedConversation,
  repositories: readonly RepositorySnapshot[]
): FeedItem | undefined {
  const snapshot = repositories.find(entry => entry.repository.id === target.repositoryId
    && entry.repository.fullName === target.repo)

  if (!snapshot) {
    return
  }

  const { kind, number } = target
  const { repository, issues, pullRequests, pinnedIssueNumbers } = snapshot
  if (kind === 'issue') {
    const issue = issues.find(item => item.number === number)
    return issue && issueFeedItem(repository, issue, pinnedIssueNumbers?.includes(number) ?? false)
  }

  const pull = pullRequests.find(item => item.number === number)
  return pull && pullFeedItem(repository, pull)
}
