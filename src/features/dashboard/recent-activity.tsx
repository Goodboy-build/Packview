import { useId } from 'react'
import { ChevronRight } from 'lucide-react'

import './recent-activity.css'

import type { FeedItem } from '@/features/overview/feed-items'

import { formatFeedDate } from '@/features/overview/feed-format'
import { FeedStatus } from '@/features/overview/feed-status'
import { summarizePullRequestChecks } from '@/features/overview/pull-request-check-summary'
import { PullRequestChecks } from '@/features/overview/pull-request-checks'
import { samePullCheckVersion, type VisiblePullCheck } from '@/features/repositories/visible-pull-checks'

interface RecentActivityProps {
  items: readonly FeedItem[]
  repository?: string | null
  onClearScope?: () => void
  onSelect: (id: string, origin: HTMLButtonElement) => void
  selectedItemId?: string | null
  activityFilterLabel?: string
  loadingPullChecks?: ReadonlyMap<string, VisiblePullCheck>
  now?: Date
}

const rowLimit = 6
const relativeTime = new Intl.RelativeTimeFormat(undefined, {
  numeric: 'auto',
  style: 'short'
})

function recentActivityItems(items: readonly FeedItem[], repository?: string | null) {
  const scope = repository?.toLowerCase()
  if (!scope) {
    return items.slice(0, rowLimit)
  }

  const recent: FeedItem[] = []
  for (const item of items) {
    if (item.repo.toLowerCase() !== scope) {
      continue
    }

    recent.push(item)
    if (recent.length === rowLimit) {
      break
    }
  }

  return recent
}

function activityDate(timestamp: string, now: Date) {
  const minutes = Math.trunc((Date.parse(timestamp) - now.getTime()) / 60_000)
  if (!Number.isFinite(minutes) || Math.abs(minutes) >= 30 * 1440) {
    return formatFeedDate(timestamp)
  }

  if (Math.abs(minutes) >= 1440) {
    return relativeTime.format(Math.trunc(minutes / 1440), 'day')
  }

  if (Math.abs(minutes) >= 60) {
    return relativeTime.format(Math.trunc(minutes / 60), 'hour')
  }

  return minutes ? relativeTime.format(minutes, 'minute') : relativeTime.format(0, 'second')
}

function activitySignal(item: FeedItem) {
  const text = item.kind === 'alert' ? item.severity || item.state : item.state
  let tone = 'neutral'
  if (item.kind === 'alert') {
    tone = item.severity === 'critical' || item.severity === 'high' ? 'failure' : 'pending'
  } else if (item.kind === 'release') {
    tone = 'release'
  } else if (item.state === 'merged' || item.state === 'closed') {
    tone = 'closed'
  } else if (item.state === 'open') {
    tone = 'success'
  }

  return {
    text,
    tone
  }
}

export function RecentActivity({
  items, repository, onClearScope, onSelect, selectedItemId, activityFilterLabel, loadingPullChecks, now = new Date()
}: RecentActivityProps) {
  const headingId = useId()
  const recent = recentActivityItems(items, repository)
  const scopeLabel = activityFilterLabel || repository || 'Across repositories'
  const footerScope = repository
    ? [repository, activityFilterLabel].filter(Boolean).join(' · ')
    : 'Select a repository to scope activity'

  return (
    <section
      className='recent-activity'
      aria-labelledby={headingId}
    >
      <header className='recent-activity-heading'>
        <h2 id={headingId}>Recent activity</h2>
        {repository && onClearScope
          ? (
            <button
              type='button'
              className='recent-activity-clear'
              onClick={onClearScope}
            >Clear scope</button>
          )
          : <span className='truncate'>{scopeLabel}</span>}
      </header>
      {recent.length > 0
        ? (
          <ul
            className='recent-activity-list'
            role='list'
          >
            {recent.map(item => {
              const signal = activitySignal(item)
              const checks = item.kind === 'pull' ? summarizePullRequestChecks(item.checks) : null
              const loading = item.kind === 'pull' && samePullCheckVersion(item, loadingPullChecks?.get(item.id))
              return (
                <li key={item.id}>
                  <button
                    type='button'
                    className='recent-activity-item'
                    aria-current={item.id === selectedItemId ? 'true' : undefined}
                    data-recent-activity-id={item.id}
                    data-pull-row={item.kind === 'pull' ? '' : undefined}
                    data-pull-id={item.kind === 'pull' ? item.id : undefined}
                    onClick={event => onSelect(item.id, event.currentTarget)}
                  >
                    <span aria-hidden='true'><FeedStatus item={item} /></span>
                    <span className='recent-activity-text'>
                      <span
                        className='recent-activity-title truncate'
                        title={item.title}
                      >{item.title}</span>
                      <span className='recent-activity-meta'>
                        <span
                          className='truncate'
                          title={item.repo}
                        >{item.repo}</span>
                        <span aria-hidden='true'>·</span>
                        <time
                          dateTime={item.updatedAt}
                          title={formatFeedDate(item.updatedAt, true)}
                        >{activityDate(item.updatedAt, now)}</time>
                      </span>
                    </span>
                    {checks || loading
                      ? (
                        <span
                          className='recent-activity-signal'
                          data-tone={checks?.tone}
                        >
                          <PullRequestChecks
                            checks={item.checks}
                            loading={loading}
                          />
                        </span>
                      )
                      : (
                        <span
                          className='recent-activity-signal'
                          data-tone={signal.tone}
                        >{signal.text}</span>
                      )}
                    <ChevronRight
                      className='size-3.5 text-muted-foreground'
                      aria-hidden='true'
                    />
                  </button>
                </li>
              )
            })}
          </ul>
        )
        : <p className='recent-activity-empty'>{repository ? 'No recent activity for this repository.' : 'No recent activity.'}</p>}
      <footer className='recent-activity-footer'>
        <span
          className='truncate'
          title={repository ? footerScope : undefined}
        >{footerScope}</span>
        <span className='shrink-0'>{recent.length} shown</span>
      </footer>
    </section>
  )
}
