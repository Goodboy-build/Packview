import {
  CircleDot, CircleDotDashed, CircleX, GitMerge, GitPullRequest, GitPullRequestClosed,
  GitPullRequestDraft, ShieldAlert, Tag
} from 'lucide-react'

import type { FeedItem } from './feed-items'

interface FeedStatusProps {
  item: Pick<FeedItem, 'kind' | 'state' | 'severity'>
  showLabel?: boolean
}

export function FeedStatus({ item, showLabel = false }: FeedStatusProps) {
  const { kind, state, severity } = item
  let Icon = CircleDot
  let tone = 'positive'
  let label = state

  if (kind === 'alert') {
    Icon = ShieldAlert
    tone = severity === 'critical' || severity === 'high' ? 'danger' : 'caution'
    label = severity || state
  } else if (kind === 'release') {
    Icon = Tag
    tone = 'info'
  } else if (kind === 'pull') {
    Icon = GitPullRequest
    if (state === 'merged') {
      Icon = GitMerge
      tone = 'merged'
    } else if (state === 'closed') {
      Icon = GitPullRequestClosed
      tone = 'danger'
    } else if (state === 'draft') {
      Icon = GitPullRequestDraft
      tone = 'neutral'
    }
  } else if (state === 'closed') {
    Icon = CircleX
    tone = 'merged'
  } else if (state !== 'open') {
    Icon = CircleDotDashed
    tone = 'neutral'
  }

  return (
    <span
      className='pack-feed-status inline-flex shrink-0 items-center gap-1.5 capitalize'
      data-tone={tone}
      title={label}
    >
      <Icon
        className={kind === 'release' && showLabel ? 'size-3.5' : 'size-4'}
        aria-hidden='true'
      />
      <span className={showLabel ? undefined : 'sr-only'}>{label}</span>
    </span>
  )
}
