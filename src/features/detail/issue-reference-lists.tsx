import { useId, useState } from 'react'
import { Switch } from '@base-ui/react/switch'
import { ChevronRight, Lock } from 'lucide-react'

import type { IssueRelationships, LinkedPullRequest, RelatedIssue } from '@/lib/bindings'

import { LoadingIcon } from '@/components/ui/loading-icon'
import { FeedStatus } from '@/features/overview/feed-status'
import { IssueLinkedPulls } from '@/features/overview/issue-linked-pulls'
import { cn } from '@/lib/utils'

import { DetailLink } from './issue-details'

interface IssueReferenceListsProps {
  details?: IssueRelationships | null
  loading?: boolean
  repository: string
  onOpenRelatedUrl?: (url: string, origin?: HTMLElement) => Promise<void>
  onOpenLinkedPull: (link: LinkedPullRequest, origin: HTMLButtonElement) => Promise<void>
}

interface IssueReference extends Pick<RelatedIssue, 'repository' | 'number' | 'title' | 'state' | 'url' | 'pullRequests'> {
  kind: 'issue' | 'pull'
  draft?: boolean
  private?: boolean
  timestamp?: string | null
}

const relativeTime = new Intl.RelativeTimeFormat(undefined, {
  numeric: 'auto',
  style: 'narrow'
})

const fullTime = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium',
  timeStyle: 'long'
})

const timeUnits = [
  ['year', 31_536_000],
  ['month', 2_592_000],
  ['week', 604_800],
  ['day', 86_400],
  ['hour', 3600],
  ['minute', 60]
] as const

function referenceKey(item: IssueReference) {
  return `${item.repository.toLowerCase()}#${item.number}`
}

function uniqueReferences(items: readonly IssueReference[]) {
  const keys = new Set<string>()
  return items.filter(item => {
    const key = referenceKey(item)
    if (keys.has(key)) {
      return false
    }

    keys.add(key)
    return true
  })
}

function relativeTimestamp(date: number, now: number) {
  const seconds = (date - now) / 1000
  const unit = timeUnits.find(([, length]) => Math.abs(seconds) >= length)
  return unit ? relativeTime.format(Math.trunc(seconds / unit[1]), unit[0]) : relativeTime.format(0, 'second')
}

interface ReferenceListProps extends Omit<IssueReferenceListsProps, 'details'> {
  title: string
  items: readonly IssueReference[]
  mention?: boolean
  canHideClosed?: boolean
}

function ReferenceList({ title, items, loading, repository, mention = false, canHideClosed = false, onOpenRelatedUrl, onOpenLinkedPull }: ReferenceListProps) {
  const id = useId()
  const itemsId = `${id}-items`
  const [expanded, setExpanded] = useState(true)
  const [hideClosed, setHideClosed] = useState(false)
  const [now] = useState(Date.now)
  if (!items.length) {
    return null
  }

  const visibleItems = hideClosed ? items.filter(item => item.state.toLowerCase() !== 'closed') : items

  return (
    <section
      className='min-w-0 overflow-hidden rounded-md border border-border'
      aria-labelledby={`${id}-heading`}
      aria-busy={loading}
    >
      <div className='pack-detail-block flex items-center bg-card'>
        <h3
          id={`${id}-heading`}
          className='min-w-0 flex-1'
        >
          <button
            type='button'
            className='pack-feed-row flex min-h-9 w-full items-center gap-2 px-2.5 py-1.5 text-left text-xs font-medium'
            aria-expanded={expanded}
            aria-controls={itemsId}
            onClick={() => setExpanded(value => !value)}
          >
            <LoadingIcon
              loading={loading}
              className='text-muted-foreground'
            >
              <ChevronRight className={cn('pack-detail-chevron size-full', expanded && 'rotate-90')} />
            </LoadingIcon>
            {title}
            <span className='rounded-full bg-accent px-1.5 text-[11px] tabular-nums text-muted-foreground'>{visibleItems.length}</span>
          </button>
        </h3>
        {canHideClosed && (
          <label className='relative flex min-h-9 shrink-0 cursor-pointer items-center gap-1.5 px-2.5 text-xs whitespace-nowrap text-muted-foreground'>
            <span id={`${id}-hide-closed`}>Hide closed</span>
            <Switch.Root
              checked={hideClosed}
              onCheckedChange={setHideClosed}
              aria-labelledby={`${id}-hide-closed`}
              aria-controls={itemsId}
              className='inline-flex h-4 w-7 items-center rounded-full border border-input bg-background focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring motion-safe:transition-colors data-checked:border-ring data-checked:bg-ring'
            >
              <Switch.Thumb className='size-2.5 translate-x-0.5 rounded-full bg-muted-foreground motion-safe:transition-transform data-checked:translate-x-3.5 data-checked:bg-primary-foreground' />
            </Switch.Root>
          </label>
        )}
      </div>
      <ul
        id={itemsId}
        role='list'
        hidden={!expanded}
        className='pack-detail-rows divide-y divide-border border-t border-border'
      >
        {visibleItems.map(item => {
          const state = item.draft && item.state.toLowerCase() === 'open' ? 'draft' : item.state.toLowerCase() || 'unknown'
          const showRepository = !mention && item.repository.toLowerCase() !== repository.toLowerCase()
          const timestamp = item.timestamp ? Date.parse(item.timestamp) : Number.NaN
          const pulls = item.pullRequests?.totalCount ? item.pullRequests : undefined
          return (
            <li
              key={referenceKey(item)}
              className={pulls && 'grid grid-cols-[auto_minmax(0,1fr)_auto_auto] gap-x-2'}
            >
              <DetailLink
                url={item.url}
                onOpen={onOpenRelatedUrl}
                tooltip={mention ? item.title : undefined}
                className={cn(
                  'pack-feed-row min-h-9 w-full items-center gap-2 px-2.5 py-1.5 text-left text-[13px] leading-snug',
                  pulls ? 'col-span-full row-start-1 grid grid-cols-subgrid' : 'flex'
                )}
              >
                <span className='flex shrink-0'>
                  <FeedStatus item={{
                    kind: item.kind,
                    state,
                    severity: null
                  }}
                  />
                </span>
                <span className={cn('min-w-0 flex-1 wrap-anywhere', mention && 'flex items-baseline gap-1.5')}>
                  <span
                    data-detail-link-text={mention ? '' : undefined}
                    className={cn('font-medium', mention && 'min-w-0 flex-1 truncate')}
                  >{item.title}</span>
                  {!mention && ' '}
                  <span className={cn('font-mono text-[11px] text-muted-foreground', mention && 'shrink-0')}>
                    {showRepository && <>{item.repository}<wbr /></>}
                    <span className='whitespace-nowrap'>
                      #{item.number}
                      {item.private && (
                        <>
                          <Lock
                            className='ms-1 inline-block size-3 align-middle'
                            aria-hidden='true'
                          />
                          <span className='sr-only'>Private repository</span>
                        </>
                      )}
                    </span>
                  </span>
                </span>
                {item.timestamp && Number.isFinite(timestamp) && (
                  <time
                    dateTime={item.timestamp}
                    title={fullTime.format(timestamp)}
                    className='col-start-4 shrink-0 whitespace-nowrap text-[11px] tabular-nums text-muted-foreground'
                  >
                    {relativeTimestamp(timestamp, now)}
                  </time>
                )}
              </DetailLink>
              {pulls && (
                <span className='relative col-start-3 row-start-1 inline-flex items-center self-center'>
                  <IssueLinkedPulls
                    issueRepo={item.repository}
                    links={pulls.links}
                    totalCount={pulls.totalCount}
                    onOpen={onOpenLinkedPull}
                  />
                </span>
              )}
            </li>
          )
        })}
        {!visibleItems.length && <li className='px-2.5 py-2 text-xs text-muted-foreground'>All sub-issues are closed.</li>}
      </ul>
    </section>
  )
}

export function IssueReferenceLists({ details, ...listProps }: IssueReferenceListsProps) {
  const subIssues = uniqueReferences((details?.relatedIssues ?? [])
    .filter(issue => issue.kind === 'subIssue')
    .map(issue => ({
      ...issue,
      kind: 'issue',
      timestamp: issue.updatedAt
    })))

  const mentions = uniqueReferences((details?.mentionedIn ?? [])
    .map(mention => ({
      ...mention,
      timestamp: mention.referencedAt
    }))
    .sort((left, right) => (Date.parse(right.referencedAt) || 0) - (Date.parse(left.referencedAt) || 0)))

  if (!subIssues.length && !mentions.length) {
    return null
  }

  return (
    <div className='space-y-3 border-b border-border p-4'>
      <ReferenceList
        title='Sub-issues'
        items={subIssues}
        {...listProps}
        canHideClosed
      />
      <ReferenceList
        title='Mentioned in'
        items={mentions}
        {...listProps}
        mention
      />
    </div>
  )
}
