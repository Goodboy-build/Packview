import { type FormEvent, memo, type ReactNode, useEffect, useId, useMemo, useRef, useState } from 'react'
import { useHotkeys } from 'react-hotkeys-hook'
import { Button } from '@base-ui/react/button'
import { Dialog } from '@base-ui/react/dialog'
import { ArrowRight, ChevronRight, ExternalLink, MessageSquare, X } from 'lucide-react'

import './detail-motion.css'

import type { DiscussionMarker, IssueComment, IssueRelationships, LinkedPullRequest, PullRequestDevelopment, PullReviewEntry } from '@/lib/bindings'

import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { formatFeedDate } from '@/features/overview/feed-format'
import { type FeedItem, kindNames } from '@/features/overview/feed-items'
import { FeedStatus } from '@/features/overview/feed-status'
import { IssueLinkedPulls } from '@/features/overview/issue-linked-pulls'
import { PullRequestChecks } from '@/features/overview/pull-request-checks'
import { cn } from '@/lib/utils'
import { workspaceClient } from '@/lib/workspace-client'

import { AuthorAvatar } from './author-avatar'
import { CommentReactions } from './comment-reactions'
import { CopyItemNumber } from './copy-item-number'
import { CopyTextButton } from './copy-text-button'
import { IssueContextChips } from './issue-context-chips'
import { IssueDetails } from './issue-details'
import { IssueReferenceLists } from './issue-reference-lists'
import { LabelBadge } from './label-badge'
import { Markdown } from './markdown'
import { DevelopmentLinks } from './pull-development'
import { discussionReason, discussionTimeline, reviewLabel } from './pull-discussion-data'
import { VulnerabilityPanel } from './vulnerability-panel'

interface ItemDetailProps {
  item: FeedItem
  detailTitleId?: string
  modal?: boolean
  comments: readonly IssueComment[]
  checksLoading?: boolean
  reviews?: readonly PullReviewEntry[]
  discussionMarkers?: readonly DiscussionMarker[]
  pullDevelopment?: PullRequestDevelopment | null
  pullDevelopmentStale?: boolean
  issueDetails?: IssueRelationships | null
  issueDetailsLoading?: boolean
  linkedItemPending?: boolean
  mergeAction?: ReactNode
  onOpenRelatedUrl?: (url: string, origin?: HTMLElement, link?: LinkedPullRequest) => Promise<void>
  commentsLoading?: boolean
  commentsError?: string | null
  canComment: boolean
  onPostComment: (body: string) => Promise<void>
  onOpenGitHub: () => Promise<void>
  onFilterLabel?: (name: string) => void
  onClose: () => void
}

export function ItemDetail({
  item, detailTitleId, modal = false, comments, reviews, discussionMarkers, pullDevelopment, pullDevelopmentStale,
  issueDetails, issueDetailsLoading, linkedItemPending, mergeAction, onOpenRelatedUrl,
  checksLoading, commentsLoading, commentsError, canComment, onPostComment, onOpenGitHub, onFilterLabel, onClose
}: ItemDetailProps) {
  const generatedTitleId = useId()
  const titleId = detailTitleId ?? generatedTitleId
  const discussionTitleId = useId()
  const close = useRef<HTMLButtonElement>(null)
  const [openError, setOpenError] = useState('')
  const [opening, setOpening] = useState(false)
  const openInProgress = useRef(false)
  const linkedPulls = item.kind === 'issue' ? issueDetails?.linkedPullRequests : undefined
  const projects = item.kind === 'issue' ? issueDetails?.projects ?? [] : []
  const parent = item.kind === 'issue' ? issueDetails?.relatedIssues?.find(issue => issue.kind === 'parent') : undefined
  const blockers = item.kind === 'issue' ? issueDetails?.relatedIssues?.filter(issue => issue.kind === 'blockedBy') ?? [] : []
  const milestoneKnown = Boolean(issueDetails?.checkedAt && !issueDetails.unavailable.includes('milestone'))
  const cachedMilestone = item.kind === 'issue' ? item.milestone : undefined
  const milestone = milestoneKnown ? issueDetails?.milestone : issueDetails?.milestone ?? cachedMilestone
  const hasContextChips = projects.length > 0 || Boolean(parent) || blockers.length > 0 || (item.kind === 'issue' && Boolean(milestone))
  const labelsLabel = item.labels.length ? 'Labels' : 'Tag'

  function openLinkedPull(link: LinkedPullRequest, origin: HTMLButtonElement) {
    return onOpenRelatedUrl ? onOpenRelatedUrl(link.url, origin, link) : workspaceClient.open(link.url)
  }

  const entries = useMemo(() => discussionTimeline(comments, reviews ?? []), [comments, reviews])
  const markers = useMemo(() => new Map(discussionMarkers?.map(marker => [marker.id, marker])), [discussionMarkers])
  const isPull = item.kind === 'pull'
  const development = isPull && !linkedItemPending ? pullDevelopment : undefined
  const branches = development?.branches
  const reactions = item.kind === 'issue' ? issueDetails?.reactions : development?.reactions
  const entryLabel = isPull ? 'entry' : 'comment'
  const entriesLabel = isPull ? 'entries' : 'comments'

  useEffect(() => {
    if (!modal) {
      close.current?.focus()
    }
  }, [item.id, modal])

  async function openGitHub() {
    if (openInProgress.current) {
      return
    }

    openInProgress.current = true
    setOpening(true)
    setOpenError('')
    try {
      await onOpenGitHub()
    } catch (error) {
      setOpenError(String(error))
    } finally {
      openInProgress.current = false
      setOpening(false)
    }
  }

  const closeButton = (
    <Button
      ref={close}
      className='pack-feed-control grid size-7 place-items-center rounded'
      aria-label='Close details'
      data-detail-close=''
      onClick={modal ? undefined : onClose}
    >
      <X className='size-4' />
    </Button>
  )

  return (
    <aside
      className='pack-feed flex h-full min-h-0 min-w-0 flex-col overflow-hidden'
      aria-labelledby={titleId}
      data-item-detail=''
      data-conversation-detail={item.kind === 'issue' || isPull ? '' : undefined}
    >
      <div className='pack-feed-tools flex shrink-0 items-center justify-between gap-2 border-b border-border p-2.5'>
        <span className='group/copy flex min-w-0 items-center gap-1 px-1 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase'>
          <span className='truncate'>{kindNames[item.kind]}</span>
          {item.number !== null && (item.kind === 'issue' || item.kind === 'pull') && (
            <CopyItemNumber
              key={item.id}
              number={item.number}
              label={item.kind === 'issue' ? 'Copy issue number' : 'Copy pull request number'}
            />
          )}
          {item.number !== null && item.kind === 'alert' && <span className='shrink-0 font-mono'>#{item.number}</span>}
        </span>
        <div className='flex shrink-0 gap-1'>
          {mergeAction}
          {item.url && (
            <Tooltip>
              <TooltipTrigger
                render={<Button />}
                className='pack-feed-control grid size-7 place-items-center rounded'
                aria-label='Open in GitHub'
                onClick={() => void openGitHub()}
                disabled={opening}
              >
                <ExternalLink
                  className='size-3.5'
                  aria-hidden='true'
                />
              </TooltipTrigger>
              <TooltipContent side='bottom'>Open in GitHub</TooltipContent>
            </Tooltip>
          )}
          {modal ? <Dialog.Close render={closeButton} /> : closeButton}
        </div>
      </div>
      {openError && <p
        role='alert'
        className='border-b border-border px-4 py-2 text-xs text-muted-foreground'
      >{openError}</p>}
      <div className='min-h-0 flex-1 overflow-y-auto overscroll-contain'>
        <div className='border-b border-border p-4'>
          <div className='pack-detail-block'>
            <div className='mb-2 flex min-w-0 items-center gap-2 text-xs text-muted-foreground'>
              <span
                className={branches ? 'max-w-[40%] shrink-0 truncate' : 'min-w-0 break-all'}
                title={branches ? item.repo : undefined}
              >{item.repo}</span>
              {branches && (
                <span
                  role='group'
                  aria-label='Pull request branches'
                  className='inline-flex min-w-0 items-center gap-1'
                >
                  <span aria-hidden='true'>·</span>
                  <span className='sr-only'>Source branch </span>
                  <span
                    className='truncate'
                    title={branches.head}
                  >{branches.head}</span>
                  <CopyTextButton
                    key={item.id}
                    label='Copy source branch'
                    getText={() => branches.head}
                    className='size-5 shrink-0 [&>svg]:size-3'
                  />
                  <ArrowRight
                    className='size-3 shrink-0'
                    aria-hidden='true'
                  />
                  <span className='sr-only'>Target branch </span>
                  <span
                    className='truncate'
                    title={branches.base}
                  >{branches.base}</span>
                </span>
              )}
            </div>
            <h2
              id={titleId}
              className='text-lg leading-snug font-semibold [overflow-wrap:anywhere]'
            >{item.title}</h2>
          </div>
          <div className='pack-detail-block mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground'>
            <FeedStatus
              item={item}
              showLabel
            />
            {isPull && !linkedItemPending && (
              <PullRequestChecks
                checks={item.checks}
                loading={checksLoading}
                badge
              />
            )}
            {!linkedItemPending && (
              <AuthorByline item={item}>
                {item.kind === 'issue' && (
                  <IssueLinkedPulls
                    links={linkedPulls ?? []}
                    issueRepo={item.repo}
                    byline
                    loading={issueDetailsLoading && (linkedPulls == null || linkedPulls.length > 0)}
                    onOpen={openLinkedPull}
                  />
                )}
              </AuthorByline>
            )}
          </div>
          {item.kind !== 'alert' && (hasContextChips || item.labels.length > 0 || item.tag) && (
            <ul
              aria-label={hasContextChips ? 'Issue badges' : labelsLabel}
              aria-busy={(hasContextChips && issueDetailsLoading) || undefined}
              className={cn(
                'pack-detail-rows mt-3 flex flex-wrap gap-1.5',
                item.kind === 'issue' && 'items-center [&>li]:flex [&>li]:min-w-0 [&>li]:max-w-full [&>li]:flex-col [&>li]:items-start'
              )}
            >
              {hasContextChips && (
                <IssueContextChips
                  projects={projects}
                  parent={parent}
                  blockers={blockers}
                  milestone={milestone}
                  loading={issueDetailsLoading}
                  onOpenRelatedUrl={onOpenRelatedUrl}
                />
              )}
              {item.labels.map(label => (
                <li key={label.name}>
                  <LabelBadge
                    label={label}
                    onFilter={item.kind === 'issue' || isPull ? onFilterLabel : undefined}
                  />
                </li>
              ))}
              {item.tag && (
                <li>
                  <LabelBadge label={{
                    name: item.tag,
                    color: null
                  }}
                  />
                </li>
              )}
            </ul>
          )}
          {item.kind === 'issue' && (
            <IssueDetails
              key={item.id}
              details={issueDetails}
              repository={item.repo}
              loading={issueDetailsLoading}
              onOpenRelatedUrl={onOpenRelatedUrl}
            />
          )}
          {development?.issues && (
            <DevelopmentLinks
              key={item.id}
              issues={development.issues}
              repository={item.repo}
              state={item.state}
              stale={pullDevelopmentStale || development.linksStale}
              onOpenRelatedUrl={onOpenRelatedUrl}
            />
          )}
          {item.kind !== 'alert' && item.body?.trim() && (
            <section
              aria-label='Description'
              className='pack-detail-block mt-4'
            >
              <Markdown
                text={item.body}
                fullName={item.repo}
              />
            </section>
          )}
          <CommentReactions
            reactions={reactions}
            className='pack-detail-block mt-3'
          />
        </div>
        {linkedItemPending && (
          <p className='border-b border-border p-4 text-xs text-muted-foreground'>Pull request details are unavailable in the local cache.</p>
        )}
        {item.kind === 'alert' && <VulnerabilityPanel item={item} />}
        {item.kind === 'issue' && (
          <IssueReferenceLists
            details={issueDetails}
            loading={issueDetailsLoading}
            repository={item.repo}
            onOpenRelatedUrl={onOpenRelatedUrl}
            onOpenLinkedPull={openLinkedPull}
          />
        )}
        {!linkedItemPending && (item.kind === 'issue' || item.kind === 'pull') && (
          <section
            aria-label={item.kind === 'issue' ? 'Issue comments' : 'Pull request discussion'}
            className='p-4'
          >
            {(entries.length > 0 || (isPull && !commentsLoading)) && (
              <>
                <h3
                  id={discussionTitleId}
                  className='pack-detail-block mb-3 inline-flex items-center gap-2 text-sm font-medium'
                >
                  <MessageSquare
                    className='size-4 text-muted-foreground'
                    aria-hidden='true'
                  />
                  Discussion
                  <span className='text-xs font-normal tabular-nums text-muted-foreground'>
                    {entries.length} {entries.length === 1 ? entryLabel : entriesLabel}
                  </span>
                </h3>
                {entries.length > 0 && <ol
                  key={item.id}
                  aria-labelledby={discussionTitleId}
                  className='pack-detail-rows mb-4 space-y-3'
                  role='list'
                >
                  {entries.map(entry => (
                    <DiscussionEntry
                      key={entry.id}
                      entry={entry}
                      reason={discussionReason(entry, markers.get(entry.id))}
                      fullName={item.repo}
                      showReactions={isPull}
                    />
                  ))}
                </ol>}
              </>
            )}
            {commentsLoading && <p
              className='mb-3 text-xs text-muted-foreground'
              role='status'
            >{isPull ? 'Refreshing discussion…' : 'Loading comments…'}</p>}
            {commentsError && <p
              className='mb-3 text-xs text-muted-foreground'
              role='status'
            >{commentsError}</p>}
            {item.kind === 'pull' && !entries.length && !commentsLoading && !commentsError && (
              <p className='text-xs text-muted-foreground'>No discussion yet.</p>
            )}
            {item.kind === 'issue' && (
              <CommentComposer
                key={item.id}
                canComment={canComment}
                onPostComment={onPostComment}
              />
            )}
          </section>
        )}
      </div>
    </aside>
  )
}

interface AuthorBylineProps {
  item: FeedItem
  children?: ReactNode
}

function AuthorByline({ item, children }: AuthorBylineProps) {
  const opening = item.kind === 'issue' || item.kind === 'pull'
  const date = opening ? item.createdAt : item.updatedAt
  const author = item.author || (opening ? 'Unknown author' : null)

  return (
    <span className='inline-flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1'>
      {author && (
        <span className='inline-flex min-w-0 items-center gap-1.5 font-medium text-foreground wrap-anywhere'>
          <AuthorAvatar
            login={item.author}
            avatarUrl={item.authorAvatarUrl}
            className='size-5'
          />
          {author}
        </span>
      )}
      <span className='inline-flex min-w-0 flex-wrap items-center gap-x-1.5'>
        <span>
          {opening ? 'opened on ' : ''}
          <time
            dateTime={date}
            title={formatFeedDate(date, true)}
          >{formatFeedDate(date)}</time>
        </span>
        {children}
      </span>
    </span>
  )
}

interface DiscussionCardProps {
  entry: ReturnType<typeof discussionTimeline>[number]
  fullName: string
  showReactions: boolean
}

interface DiscussionEntryProps extends DiscussionCardProps {
  reason?: string
}

function DiscussionEntry({ reason, ...content }: DiscussionEntryProps) {
  const { entry } = content
  const [expanded, setExpanded] = useState(false)

  return (
    <li className='relative not-last:before:absolute not-last:before:top-4 not-last:before:-bottom-3 not-last:before:left-[15px] not-last:before:w-px not-last:before:bg-border'>
      {reason
        ? (
          <details
            className='pack-discussion-disclosure group relative rounded-lg border border-border bg-background'
            open={expanded}
            onToggle={event => setExpanded(event.currentTarget.open)}
          >
            <summary className='pack-feed-row flex min-h-9 cursor-pointer list-none flex-wrap items-center gap-x-2 gap-y-1 rounded-lg px-2.5 py-1.5 text-xs focus-visible:outline-ring'>
              <ChevronRight
                className='pack-detail-chevron size-4 shrink-0 text-muted-foreground group-open:rotate-90'
                aria-hidden='true'
              />
              <AuthorAvatar
                login={entry.author}
                avatarUrl={entry.authorAvatarUrl}
                className='size-5'
              />
              <span className='font-semibold wrap-anywhere'>{entry.author || 'Unknown author'}</span>
              <span className='rounded-full border border-border px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground'>
                {reason}
              </span>
              <time
                className='text-muted-foreground'
                dateTime={entry.createdAt}
                title={formatFeedDate(entry.createdAt, true)}
              >
                {formatFeedDate(entry.createdAt)}
              </time>
            </summary>
            {expanded && (
              <div className='pack-detail-block border-t border-border'>
                <DiscussionContent
                  {...content}
                  disclosure
                />
              </div>
            )}
          </details>
        )
        : <DiscussionCard {...content} />}
    </li>
  )
}

const DiscussionCard = memo(function DiscussionCard(content: DiscussionCardProps) {
  const { entry } = content
  return (
    <div className='relative flex items-start gap-2.5'>
      <AuthorAvatar
        login={entry.author}
        avatarUrl={entry.authorAvatarUrl}
        className='relative size-8'
      />
      <article className='min-w-0 flex-1 overflow-hidden rounded-lg border border-border'>
        <DiscussionContent {...content} />
      </article>
    </div>
  )
})

interface DiscussionContentProps extends DiscussionCardProps {
  disclosure?: boolean
}

function DiscussionContent({ entry, fullName, showReactions, disclosure = false }: DiscussionContentProps) {
  const { author, createdAt, updatedAt, body, kind, path, line, url } = entry
  const edited = updatedAt && Date.parse(updatedAt) > Date.parse(createdAt) ? updatedAt : null
  const [linkError, setLinkError] = useState(false)
  const fileContext = path && (line === null ? path : `${path}:${line}`)
  const showReview = kind === 'review' && (!disclosure || entry.state?.toUpperCase() !== 'DISMISSED')
  const showGitHub = kind !== 'comment' && url
  const showHeader = !disclosure || showReview || kind === 'lineComment' || edited || showGitHub

  return (
    <>
      {showHeader && (
        <header className='pack-feed-tools flex flex-wrap items-baseline gap-x-2 gap-y-0.5 px-3 py-2 text-xs wrap-anywhere'>
          {!disclosure && <span className='font-semibold'>{author || 'Unknown author'}</span>}
          {showReview && (
            <span className='rounded-full border border-border px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground'>
              {reviewLabel(entry.state)}
            </span>
          )}
          {kind === 'lineComment' && (
            <span className='text-muted-foreground'>{entry.replyToId ? 'Review reply' : 'Line comment'}</span>
          )}
          {!disclosure && (
            <time
              className='text-muted-foreground'
              dateTime={createdAt}
              title={formatFeedDate(createdAt, true)}
            >{formatFeedDate(createdAt)}</time>
          )}
          {edited && <span
            className='text-[11px] text-muted-foreground'
            title={formatFeedDate(edited, true)}
          >Edited</span>}
          {showGitHub && (
            <Tooltip>
              <TooltipTrigger
                render={<Button />}
                className='pack-feed-control ml-auto grid size-6 shrink-0 place-items-center rounded'
                aria-label='Open discussion entry in GitHub'
                onClick={() => {
                  setLinkError(false)
                  void workspaceClient.open(showGitHub).catch(() => setLinkError(true))
                }}
              >
                <ExternalLink
                  className='size-3.5'
                  aria-hidden='true'
                />
              </TooltipTrigger>
              <TooltipContent side='bottom'>Open in GitHub</TooltipContent>
            </Tooltip>
          )}
        </header>
      )}
      {fileContext && (
        <p className={cn('px-3 py-1.5 text-xs text-muted-foreground wrap-anywhere', showHeader && 'border-t border-border/70')}>
          <code>{fileContext}</code>
        </p>
      )}
      {linkError && (
        <p
          role='status'
          className='px-3 py-1 text-xs text-muted-foreground'
        >Could not open this entry on GitHub.</p>
      )}
      {body.trim() && (
        <div className={cn('px-3 py-2.5', (showHeader || fileContext) && 'border-t border-border')}>
          <Markdown
            text={body}
            fullName={fullName}
          />
        </div>
      )}
      {showReactions && (
        <CommentReactions
          reactions={entry.reactions}
          className='px-3 pb-2.5'
        />
      )}
    </>
  )
}

interface CommentComposerProps {
  canComment: boolean
  onPostComment: (body: string) => Promise<void>
}

function CommentComposer({ canComment, onPostComment }: CommentComposerProps) {
  const draftId = useId()
  const [draft, setDraft] = useState('')
  const [posting, setPosting] = useState(false)
  const [error, setError] = useState('')
  const postingRef = useRef(false)
  const draftHotkeys = useHotkeys<HTMLTextAreaElement>('meta+enter, ctrl+enter', event => {
    if (event.isComposing || !(event.currentTarget instanceof HTMLTextAreaElement)) {
      return
    }

    event.preventDefault()
    if (!event.repeat) {
      event.currentTarget.form?.requestSubmit()
    }
  }, {
    enableOnFormTags: ['textarea'],
    useKey: true
  })

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const body = draft.trim()
    if (!canComment || !body || postingRef.current) {
      return
    }

    postingRef.current = true
    setPosting(true)
    setError('')
    try {
      await onPostComment(body)
      setDraft('')
    } catch (cause) {
      setError(String(cause))
    } finally {
      setPosting(false)
      postingRef.current = false
    }
  }

  return (
    <form
      className='pack-detail-block flex flex-col gap-2 rounded-lg border border-border p-3'
      onSubmit={event => void submit(event)}
    >
      <label
        className='text-xs font-medium'
        htmlFor={draftId}
      >Add a comment</label>
      <textarea
        ref={draftHotkeys}
        id={draftId}
        className='pack-feed-search min-h-20 w-full resize-y rounded-md border border-border p-2 text-[13px]'
        value={draft}
        rows={3}
        readOnly={posting}
        onChange={event => setDraft(event.target.value)}
      />
      {error && <p
        role='alert'
        className='text-xs text-muted-foreground'
      >{error}</p>}
      {!canComment && <p className='text-xs text-muted-foreground'>Connect to GitHub to post a comment.</p>}
      <Button
        aria-keyshortcuts='Meta+Enter Control+Enter'
        className='pack-feed-control self-end rounded-md border border-border px-3 py-1.5 text-xs font-medium'
        disabled={!canComment || !draft.trim() || posting}
        type='submit'
      >{posting ? 'Posting…' : 'Post comment'}</Button>
    </form>
  )
}
