import type { FeedItem } from '@/features/overview/feed-items'
import type { ClosingIssue } from '@/lib/bindings'

import { IssueLinkList } from './issue-details'
import { usePullClosingIssues } from './use-pull-closing-issues'

interface DevelopmentLinksProps {
  issues: readonly ClosingIssue[]
  repository: string
  state: string
  stale?: boolean
  onOpenRelatedUrl?: (url: string, origin?: HTMLElement) => Promise<void>
}

export function DevelopmentLinks({ issues, repository, state, stale, onOpenRelatedUrl }: DevelopmentLinksProps) {
  if (!issues.length) {
    return null
  }

  const label = state === 'open' || state === 'draft'
    ? 'Issues this pull request may close'
    : 'Issues linked to this pull request'

  return (
    <section
      aria-label={label}
      aria-description={stale ? 'Showing saved links.' : undefined}
      className='mt-4'
    >
      <IssueLinkList
        issues={issues}
        repository={repository}
        onOpenRelatedUrl={onOpenRelatedUrl}
      />
    </section>
  )
}

interface PullDevelopmentProps {
  item: FeedItem
  onOpenRelatedUrl?: (url: string, origin?: HTMLElement) => Promise<void>
}

export function PullDevelopment({ item, onOpenRelatedUrl }: PullDevelopmentProps) {
  const closing = usePullClosingIssues(item.repositoryId, item.repo, item.number)

  return (
    <DevelopmentLinks
      issues={closing?.issues ?? []}
      repository={item.repo}
      state={item.state}
      stale={closing?.stale}
      onOpenRelatedUrl={onOpenRelatedUrl}
    />
  )
}
