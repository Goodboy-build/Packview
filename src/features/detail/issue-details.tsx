import { type MouseEvent, type ReactNode, useEffect, useRef, useState } from 'react'
import { ChevronDown } from 'lucide-react'

import type { IssueRelationships, RelatedIssue } from '@/lib/bindings'

import { LoadingIcon } from '@/components/ui/loading-icon'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { FeedStatus } from '@/features/overview/feed-status'
import { cn } from '@/lib/utils'
import { workspaceClient } from '@/lib/workspace-client'

interface IssueDetailsProps {
  details?: IssueRelationships | null
  repository: string
  loading?: boolean
  onOpenRelatedUrl?: (url: string, origin?: HTMLElement) => Promise<void>
}

interface DetailLinkProps {
  url: string | null
  children: ReactNode
  onOpen?: (url: string, origin?: HTMLElement) => Promise<void>
  className?: string
  tooltip?: string
}

function truncatedLinkText(button: HTMLButtonElement | null) {
  return Array.from(button?.querySelectorAll<HTMLElement>('[data-detail-link-text]') ?? [])
}

function isTruncated(text: HTMLElement) {
  return text.scrollWidth > text.clientWidth
}

export function DetailLink({
  url, children, tooltip, onOpen = workspaceClient.open,
  className = 'max-w-full rounded-sm text-left font-medium text-foreground underline-offset-2 wrap-anywhere hover:text-(--live) hover:underline focus-visible:outline-ring'
}: DetailLinkProps) {
  const [failed, setFailed] = useState(false)
  const [tooltipOpen, setTooltipOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!tooltipOpen || !url || !tooltip) {
      return
    }

    const text = truncatedLinkText(trigger.current)
    const observer = new ResizeObserver(() => {
      if (!text.some(isTruncated)) {
        setTooltipOpen(false)
      }
    })

    text.forEach(element => observer.observe(element))

    return () => observer.disconnect()
  }, [tooltipOpen, tooltip, url])

  if (!url) {
    return <span className={className}>{children}</span>
  }

  function openLink(event: MouseEvent<HTMLButtonElement>) {
    if (url) {
      setFailed(false)
      void onOpen(url, event.currentTarget).catch(() => setFailed(true))
    }
  }

  const button = (
    <button
      ref={trigger}
      type='button'
      className={className}
      onClick={openLink}
    >{children}</button>
  )

  return (
    <>
      {tooltip
        ? (
          <Tooltip
            open={tooltipOpen}
            onOpenChange={(open, event) => {
              if (open && !truncatedLinkText(trigger.current).some(isTruncated)) {
                event.cancel()
                return
              }

              setTooltipOpen(open)
            }}
          >
            <TooltipTrigger render={button} />
            <TooltipContent className='wrap-anywhere'>{tooltip}</TooltipContent>
          </Tooltip>
        )
        : button}
      {failed && (
        <span
          role='status'
          className='block pt-1 text-[11px] text-muted-foreground'
        >Could not open this link.</span>
      )}
    </>
  )
}

export function IssueDetails({ details, repository, loading = false, onOpenRelatedUrl }: IssueDetailsProps) {
  const issues = details?.relatedIssues?.filter(issue => issue.kind === 'blocking') ?? []
  const showMessage = !loading && (!details?.checkedAt || details.unavailable.length > 0)

  if (!issues.length && !showMessage) {
    return null
  }

  return (
    <section
      className='mt-4'
      aria-label='Issues this issue blocks'
      aria-busy={loading}
    >
      {issues.length > 0 && (
        <IssueLinkList
          issues={issues}
          repository={repository}
          loading={loading}
          onOpenRelatedUrl={onOpenRelatedUrl}
        />
      )}
      {showMessage && (
        <p
          role='status'
          className='mt-2 text-[11px] text-muted-foreground'
        >Some issue details could not be refreshed.</p>
      )}
    </section>
  )
}

interface IssueLinkListProps {
  issues: readonly Pick<RelatedIssue, 'repository' | 'number' | 'title' | 'state' | 'url'>[]
  loading?: boolean
  repository: string
  onOpenRelatedUrl?: (url: string, origin?: HTMLElement) => Promise<void>
}

function uniqueIssueLinks(issues: IssueLinkListProps['issues']) {
  const unique = new Set<string>()
  return issues.filter(issue => {
    const key = `${issue.repository.toLowerCase()}#${issue.number}`
    if (unique.has(key)) {
      return false
    }

    unique.add(key)
    return true
  })
}

const visibleIssueCount = 3

export function IssueLinkList({ issues, repository, loading, onOpenRelatedUrl }: IssueLinkListProps) {
  const [expanded, setExpanded] = useState(false)
  const unique = uniqueIssueLinks(issues)
  const remaining = unique.length - visibleIssueCount
  const visible = expanded ? unique : unique.slice(0, visibleIssueCount)

  return (
    <ul
      role='list'
      className='pack-detail-rows divide-y divide-border overflow-hidden rounded-md border border-border'
    >
      {visible.map(issue => {
        const state = issue.state.toLowerCase() || 'unknown'
        const crossRepository = issue.repository.toLowerCase() !== repository.toLowerCase()
        const issueNumber = `#${issue.number}`
        const reference = crossRepository ? `${issue.repository}${issueNumber}` : issueNumber

        return (
          <li key={`${issue.repository.toLowerCase()}#${issue.number}`}>
            <DetailLink
              url={issue.url}
              onOpen={onOpenRelatedUrl}
              tooltip={`${issue.title} · ${reference}`}
              className='pack-feed-row flex min-h-9 w-full items-center gap-2 px-2.5 py-1.5 text-left text-[13px] leading-snug'
            >
              <LoadingIcon
                loading={loading}
                className='size-4'
              >
                <FeedStatus item={{
                  kind: 'issue',
                  state,
                  severity: null
                }}
                />
              </LoadingIcon>
              <span className='sr-only'>State: {state}</span>
              <span
                data-detail-link-text=''
                className='min-w-0 flex-1 truncate'
              >{issue.title}</span>
              <span className='inline-flex max-w-[42%] min-w-0 shrink-0 justify-end text-right font-mono text-[11px] text-muted-foreground'>
                {crossRepository && (
                  <span
                    data-detail-link-text=''
                    className='min-w-0 truncate'
                  >{issue.repository}</span>
                )}
                <span className='shrink-0 whitespace-nowrap'>{issueNumber}</span>
              </span>
            </DetailLink>
          </li>
        )
      })}
      {remaining > 0 && (
        <li key='disclosure'>
          <button
            type='button'
            className='pack-feed-row flex min-h-9 w-full items-center gap-2 px-2.5 py-1.5 text-left text-xs text-muted-foreground'
            aria-expanded={expanded}
            onClick={() => setExpanded(!expanded)}
          >
            <ChevronDown
              className={cn('pack-detail-chevron size-4 shrink-0', expanded && 'rotate-180')}
              aria-hidden='true'
            />
            {expanded ? 'Show less' : `Show ${remaining} more`}
          </button>
        </li>
      )}
    </ul>
  )
}
