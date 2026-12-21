import type { ClosingIssue } from '@/lib/bindings'

import { IssueLinkList } from './issue-details'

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
