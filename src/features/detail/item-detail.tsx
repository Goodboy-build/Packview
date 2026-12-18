import { type FormEvent, memo, useEffect, useMemo, useRef, useState } from 'react'
import { Button } from '@base-ui/react/button'
import { Dialog } from '@base-ui/react/dialog'
import { ExternalLink, MessageSquare, X } from 'lucide-react'

import type { IssueComment, PullReviewEntry } from '@/lib/bindings'

import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { formatFeedDate } from '@/features/overview/feed-format'
import { type FeedItem, kindNames } from '@/features/overview/feed-items'
import { FeedStatus } from '@/features/overview/feed-status'
import { workspaceClient } from '@/lib/workspace-client'

import { AuthorAvatar } from './author-avatar'
import { CopyItemNumber } from './copy-item-number'
import { LabelBadge } from './label-badge'
import { Markdown } from './markdown'
import { discussionTimeline, reviewLabel } from './pull-discussion-data'
import { VulnerabilityPanel } from './vulnerability-panel'

interface ItemDetailProps {
  item: FeedItem
  modal?: boolean
  comments: readonly IssueComment[]
  reviews?: readonly PullReviewEntry[]
  commentsLoading?: boolean
  commentsError?: string | null
  canComment: boolean
  onPostComment: (body: string) => Promise<void>
  onOpenGitHub: () => Promise<void>
  onClose: () => void
}

export function ItemDetail({
  item, modal = false, comments, reviews, commentsLoading, commentsError, canComment, onPostComment, onOpenGitHub, onClose
}: ItemDetailProps) {
  const close = useRef<HTMLButtonElement>(null)
  const [openError, setOpenError] = useState('')
  const [opening, setOpening] = useState(false)
  const openInProgress = useRef(false)
  const entries = useMemo(() => discussionTimeline(comments, reviews ?? []), [comments, reviews])
  const isPull = item.kind === 'pull'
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
      aria-labelledby='item-detail-title'
      onKeyDown={(event) => {
        if (!modal && event.key === 'Escape') {
          event.stopPropagation()
          onClose()
        }
      }}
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
          <p className='mb-2 break-all text-xs text-muted-foreground'>{item.repo}</p>
          <h2
            id='item-detail-title'
            className='text-lg leading-snug font-semibold [overflow-wrap:anywhere]'
          >{item.title}</h2>
          <div className='mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground'>
            <FeedStatus
              item={item}
              showLabel
            />
            <AuthorByline item={item} />
          </div>
          {item.kind !== 'alert' && (item.labels.length > 0 || item.tag) && (
            <ul
              aria-label={item.labels.length ? 'Labels' : 'Tag'}
              className='mt-3 flex flex-wrap gap-1.5'
            >
              {item.labels.map(label => (
                <li key={label.name}><LabelBadge label={label} /></li>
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
          {item.kind !== 'alert' && item.body?.trim() && (
            <section
              aria-label='Description'
              className='mt-4'
            >
              <Markdown
                text={item.body}
                fullName={item.repo}
              />
            </section>
          )}
        </div>
        {item.kind === 'alert' && <VulnerabilityPanel item={item} />}
        {(item.kind === 'issue' || item.kind === 'pull') && (
          <section
            aria-label={item.kind === 'issue' ? 'Issue comments' : 'Pull request discussion'}
            className='p-4'
          >
            {(entries.length > 0 || item.kind === 'pull') && (
              <>
                <h3
                  id='discussion-title'
                  className='mb-3 inline-flex items-center gap-2 text-sm font-medium'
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
                  aria-labelledby='discussion-title'
                  className='mb-4 space-y-3'
                  role='list'
                >
                  {entries.map(entry => (
                    <DiscussionEntry
                      key={entry.id}
                      entry={entry}
                      fullName={item.repo}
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
}

function AuthorByline({ item }: AuthorBylineProps) {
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
      <span>
        {opening ? 'opened on ' : ''}
        <time
          dateTime={date}
          title={formatFeedDate(date, true)}
        >{formatFeedDate(date)}</time>
      </span>
    </span>
  )
}

interface DiscussionEntryProps {
  entry: ReturnType<typeof discussionTimeline>[number]
  fullName: string
}

const DiscussionEntry = memo(function DiscussionEntry({ entry, fullName }: DiscussionEntryProps) {
  const { author, authorAvatarUrl, createdAt, updatedAt, body, kind, path, line, url } = entry
  const edited = updatedAt && Date.parse(updatedAt) > Date.parse(createdAt) ? updatedAt : null
  const [linkError, setLinkError] = useState(false)
  const fileContext = path && (line === null ? path : `${path}:${line}`)

  return (
    <li className='relative flex items-start gap-2.5 not-last:before:absolute not-last:before:top-4 not-last:before:-bottom-3 not-last:before:left-[15px] not-last:before:w-px not-last:before:bg-border'>
      <AuthorAvatar
        login={author}
        avatarUrl={authorAvatarUrl}
        className='relative size-8'
      />
      <article className='min-w-0 flex-1 overflow-hidden rounded-lg border border-border'>
        <header className='pack-feed-tools flex flex-wrap items-baseline gap-x-2 gap-y-0.5 px-3 py-2 text-xs wrap-anywhere'>
          <span className='font-semibold'>{author || 'Unknown author'}</span>
          {kind === 'review' && (
            <span className='rounded-full border border-border px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground'>
              {reviewLabel(entry.state)}
            </span>
          )}
          {kind === 'lineComment' && (
            <span className='text-muted-foreground'>{entry.replyToId ? 'Review reply' : 'Line comment'}</span>
          )}
          <time
            className='text-muted-foreground'
            dateTime={createdAt}
            title={formatFeedDate(createdAt, true)}
          >{formatFeedDate(createdAt)}</time>
          {edited && <span
            className='text-[11px] text-muted-foreground'
            title={formatFeedDate(edited, true)}
          >Edited</span>}
          {kind !== 'comment' && url && (
            <Tooltip>
              <TooltipTrigger
                render={<Button />}
                className='pack-feed-control ml-auto grid size-6 shrink-0 place-items-center rounded'
                aria-label='Open discussion entry in GitHub'
                onClick={() => {
                  setLinkError(false)
                  void workspaceClient.open(url).catch(() => setLinkError(true))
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
        {fileContext && (
          <p className='border-t border-border/70 px-3 py-1.5 text-xs text-muted-foreground wrap-anywhere'>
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
          <div className='border-t border-border px-3 py-2.5'>
            <Markdown
              text={body}
              fullName={fullName}
            />
          </div>
        )}
      </article>
    </li>
  )
})

interface CommentComposerProps {
  canComment: boolean
  onPostComment: (body: string) => Promise<void>
}

function CommentComposer({ canComment, onPostComment }: CommentComposerProps) {
  const [draft, setDraft] = useState('')
  const [posting, setPosting] = useState(false)
  const [error, setError] = useState('')
  const postingRef = useRef(false)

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
      className='flex flex-col gap-2 rounded-lg border border-border p-3'
      onSubmit={event => void submit(event)}
    >
      <label
        className='text-xs font-medium'
        htmlFor='issue-comment-draft'
      >Add a comment</label>
      <textarea
        id='issue-comment-draft'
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
        className='pack-feed-control self-end rounded-md border border-border px-3 py-1.5 text-xs font-medium'
        disabled={!canComment || !draft.trim() || posting}
        type='submit'
      >{posting ? 'Posting…' : 'Post comment'}</Button>
    </form>
  )
}
