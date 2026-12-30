import { useRef, useState } from 'react'
import { Button } from '@base-ui/react/button'
import { Menu } from '@base-ui/react/menu'
import { GitPullRequest } from 'lucide-react'

import type { LinkedPullRequest } from '@/lib/bindings'

import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { LoadingIcon } from '@/components/ui/loading-icon'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'

interface IssueLinkedPullsProps {
  links: readonly LinkedPullRequest[]
  issueRepo: string
  byline?: boolean
  totalCount?: number
  loading?: boolean
  onOpen: (link: LinkedPullRequest, origin: HTMLButtonElement) => Promise<void>
}

const controlClass = 'pack-feed-control grid size-7 shrink-0 place-items-center rounded text-muted-foreground'

function pullReference(link: LinkedPullRequest, issueRepo: string) {
  return `${link.repository.toLowerCase() === issueRepo.toLowerCase() ? '' : link.repository}#${link.number}`
}

function pullStateLabel(link: LinkedPullRequest) {
  switch (link.state.toLowerCase()) {
    case 'open': return link.draft ? 'Draft' : 'Open'
    case 'closed': return 'Closed'
    case 'merged': return 'Merged'
    default: return null
  }
}

export function IssueLinkedPulls({ links, issueRepo, byline = false, totalCount, loading = false, onOpen }: IssueLinkedPullsProps) {
  const trigger = useRef<HTMLButtonElement>(null)
  const [failed, setFailed] = useState(false)
  const [first] = links
  if (!first && !totalCount) {
    return loading
      ? (
        <span
          role='status'
          className='inline-flex h-6 items-center px-1 text-emerald-400'
        >
          <LoadingIcon
            loading
            className='size-4'
          ><GitPullRequest className='size-full' /></LoadingIcon>
          <span className='sr-only'>Loading linked pull requests</span>
        </span>
      )
      : null
  }

  const showLabel = byline || totalCount !== undefined
  const actionClass = showLabel
    ? 'pack-feed-control inline-flex h-6 shrink-0 items-center gap-1 rounded px-1 font-mono text-[11px] [&&]:text-emerald-400'
    : controlClass

  const icon = <GitPullRequest
    aria-hidden='true'
    className='size-4 text-emerald-400'
    strokeWidth={2.25}
  />

  const indicator = showLabel
    ? (
      <>
        <LoadingIcon
          loading={loading}
          className='size-4'
        >{icon}</LoadingIcon>
        <span aria-hidden='true'>{totalCount ?? (links.length === 1 ? `#${first.number}` : links.length)}</span>
      </>
    )
    : icon

  // A nested connection can have more links than fit in a single GitHub page.
  if (totalCount !== undefined && totalCount !== links.length) {
    return (
      <span className={actionClass}>
        {indicator}
        <span className='sr-only'>{totalCount} linked pull {totalCount === 1 ? 'request' : 'requests'}</span>
      </span>
    )
  }

  const failure = failed && (
    <span
      role='status'
      className='text-[11px] text-muted-foreground'
    >Could not open the linked pull request.</span>
  )

  function open(link: LinkedPullRequest, origin: HTMLButtonElement) {
    setFailed(false)
    void onOpen(link, origin).catch(() => setFailed(true))
  }

  if (links.length === 1) {
    const reference = pullReference(first, issueRepo)
    const state = pullStateLabel(first)
    const label = `Open linked pull request ${reference}`
    return (
      <>
        <Tooltip>
          <TooltipTrigger
            render={<Button />}
            className={actionClass}
            aria-label={label}
            aria-busy={loading || undefined}
            onClick={event => open(first, event.currentTarget)}
          >{indicator}</TooltipTrigger>
          <TooltipContent className='grid gap-0.5'>
            <span className='font-medium wrap-anywhere'>{first.title || 'Linked pull request'}</span>
            <span>{reference}{state && ` · ${state}`}</span>
          </TooltipContent>
        </Tooltip>
        {failure}
      </>
    )
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          ref={trigger}
          className={actionClass}
          aria-busy={loading || undefined}
          aria-label={`Show ${links.length} linked pull requests`}
        >{indicator}</DropdownMenuTrigger>
        <DropdownMenuContent
          align='end'
          positionMethod={showLabel ? 'fixed' : undefined}
          className='w-64 max-w-[calc(100vw-1rem)]'
        >
          {links.map(link => (
            <Menu.Item
              key={`${link.repository}:${link.number}`}
              className='grid min-h-7 gap-0.5 rounded px-2 py-1 text-xs outline-none data-highlighted:bg-accent'
              onClick={() => {
                if (trigger.current) {
                  open(link, trigger.current)
                }
              }}
            >
              <span className='truncate'>{link.title}</span>
              <span className='truncate text-muted-foreground'>{pullReference(link, issueRepo)}{pullStateLabel(link) && ` · ${pullStateLabel(link)}`}</span>
            </Menu.Item>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
      {failure}
    </>
  )
}
