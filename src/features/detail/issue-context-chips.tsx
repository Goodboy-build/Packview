import { LayoutGrid, Milestone } from 'lucide-react'

import type { IssueMilestone, IssueProject, RelatedIssue } from '@/lib/bindings'

import { LoadingIcon } from '@/components/ui/loading-icon'
import { FeedStatus } from '@/features/overview/feed-status'

import { DetailLink } from './issue-details'

interface IssueContextChipsProps {
  projects: readonly IssueProject[]
  parent?: RelatedIssue
  blockers: readonly RelatedIssue[]
  milestone?: IssueMilestone | null
  loading?: boolean
  onOpenRelatedUrl?: (url: string, origin?: HTMLElement) => Promise<void>
}

const chipClass = 'inline-flex min-w-0 max-w-full items-center gap-1.5 rounded-full border border-border bg-accent/40 px-2 py-0.5 text-left text-[11px] leading-[14px] font-medium text-foreground wrap-anywhere hover:border-input hover:bg-accent focus-visible:outline-ring'

interface RelationshipChipProps {
  issue: RelatedIssue
  label: string
  loading?: boolean
  onOpenRelatedUrl?: (url: string, origin?: HTMLElement) => Promise<void>
}

function RelationshipChip({ issue, label, loading, onOpenRelatedUrl }: RelationshipChipProps) {
  const state = issue.state.toLowerCase() || 'unknown'

  return (
    <li className='min-w-0 max-w-full'>
      <DetailLink
        url={issue.url}
        className={chipClass}
        tooltip={`${label}: ${issue.title} · ${issue.repository}#${issue.number}`}
        onOpen={onOpenRelatedUrl}
      >
        <LoadingIcon
          loading={loading}
          className='[&_svg]:size-3.5'
        >
          <FeedStatus item={{
            kind: 'issue',
            state,
            severity: null
          }}
          />
        </LoadingIcon>
        <span
          data-detail-link-text=''
          className='min-w-0 truncate'
        ><span className='text-muted-foreground'>{label}: </span>{issue.title}</span>
        <span className='sr-only'>State: {state}</span>
      </DetailLink>
    </li>
  )
}

export function IssueContextChips({ projects, parent, blockers, milestone, loading, onOpenRelatedUrl }: IssueContextChipsProps) {
  return (
    <>
      {projects.map(project => (
        <li
          key={project.url || project.title}
          className='min-w-0 max-w-full'
        >
          <DetailLink
            url={project.url}
            className={chipClass}
          >
            <LoadingIcon
              loading={loading}
              className='text-muted-foreground'
            >
              <LayoutGrid className='size-full' />
            </LoadingIcon>
            <span className='min-w-0'>
              {project.title}
              {project.status && (
                <span className='text-muted-foreground'>
                  <span aria-hidden='true'> · </span>
                  <span className='sr-only'>, status: </span>
                  {project.status}
                </span>
              )}
            </span>
          </DetailLink>
        </li>
      ))}
      {parent && (
        <RelationshipChip
          issue={parent}
          label='Parent'
          loading={loading}
          onOpenRelatedUrl={onOpenRelatedUrl}
        />
      )}
      {blockers.map(issue => (
        <RelationshipChip
          key={issue.url || `${issue.repository}#${issue.number}`}
          issue={issue}
          label='Blocked by'
          loading={loading}
          onOpenRelatedUrl={onOpenRelatedUrl}
        />
      ))}
      {milestone && (
        <li className='min-w-0 max-w-full'>
          <DetailLink
            url={milestone.url}
            className={chipClass}
            tooltip={`Milestone: ${milestone.title}`}
          >
            <LoadingIcon
              loading={loading}
              className='text-muted-foreground'
            >
              <Milestone className='size-full' />
            </LoadingIcon>
            <span
              data-detail-link-text=''
              className='min-w-0 truncate'
            >
              <span className='text-muted-foreground'>Milestone: </span>
              {milestone.title}
            </span>
          </DetailLink>
        </li>
      )}
    </>
  )
}
