import { useEffect } from 'react'

import type { useVisibleIssueLinks } from './use-visible-issue-links'
import type { useWorkspace } from './use-workspace'
import type { ConversationReference } from '@/features/detail/linked-conversation'
import type { FeedItem } from '@/features/overview/feed-items'
import type { LinkedPullRequest } from '@/lib/bindings'

import { ItemDetail } from '@/features/detail/item-detail'
import { MarkdownConversationContext } from '@/features/detail/markdown'
import { PullMergeButton } from '@/features/detail/pull-merge-button'
import { useDiscussionMarkers } from '@/features/detail/use-discussion-markers'
import { useIssueDetails } from '@/features/detail/use-issue-details'
import { usePullDevelopment } from '@/features/detail/use-pull-development'
import { usePullDiscussion } from '@/features/detail/use-pull-discussion'
import { workspaceClient } from '@/lib/workspace-client'

import { samePullCheckVersion } from './visible-pull-checks'

type DetailWorkspace = Pick<ReturnType<typeof useWorkspace>,
  'repositories' | 'refreshPullDiscussion' | 'comment' | 'loadingPullChecks' | 'mergePullRequest' | 'cliVersion'>

interface WorkspaceItemDetailProps {
  item: FeedItem
  workspace: DetailWorkspace
  modal: boolean
  detailTitleId?: string
  pending?: boolean
  onClose: () => void
  onFilterLabel: (name: string) => void
  onOpenRelatedUrl: (url: string, origin?: HTMLElement, link?: LinkedPullRequest) => Promise<void>
  onOpenMarkdownConversation: (url: string, reference?: ConversationReference, origin?: HTMLElement) => boolean
  publishIssueDetails: ReturnType<typeof useVisibleIssueLinks>['publishIssueDetails']
}

export function WorkspaceItemDetail({
  item, workspace, modal, detailTitleId, pending = false, onClose, onFilterLabel, onOpenRelatedUrl, onOpenMarkdownConversation, publishIssueDetails
}: WorkspaceItemDetailProps) {
  const snapshot = workspace.repositories.find(({ repository }) => repository.fullName === item.repo)
  const isPull = item.kind === 'pull' && !pending
  const isIssue = item.kind === 'issue'
  const pullDevelopment = usePullDevelopment(item.repositoryId, item.repo, isPull ? item.number : null)
  const pullDiscussion = usePullDiscussion(
    isPull ? item.repo : null, isPull ? item.number : null, workspace.repositories, workspace.refreshPullDiscussion
  )

  const issueDetails = useIssueDetails(
    isIssue ? item.repo : null, isIssue ? snapshot?.repository.id ?? null : null, isIssue ? item.number : null
  )

  const issueId = isIssue ? item.id : null
  const issueNumber = isIssue ? item.number : null
  const issueRepository = isIssue ? snapshot?.repository : undefined
  useEffect(() => {
    const details = issueDetails.details
    if (details && issueId && issueNumber !== null && issueRepository) {
      publishIssueDetails({
        id: issueId,
        repo: issueRepository.fullName,
        repositoryId: issueRepository.id,
        number: issueNumber
      }, {
        number: issueNumber,
        linkedPullRequests: details.linkedPullRequests,
        checkedAt: details.checkedAt,
        unavailable: details.unavailable.includes('linkedPullRequests')
      })
    }
  }, [issueDetails.details, issueId, issueNumber, issueRepository, publishIssueDetails])

  const comments = isIssue || isPull
    ? snapshot?.comments.filter(comment => comment.issueNumber === item.number) ?? []
    : []

  const { markers: discussionMarkers, loadingCache: loadingDiscussionMarkers } = useDiscussionMarkers(
    snapshot?.repository.id,
    item.repo,
    isPull || (isIssue && !pending && comments.length > 0) ? item.number : null,
    isPull
  )

  let commentsError = isPull ? undefined : snapshot?.commentsStatus.error ?? undefined
  if (pullDiscussion?.status === 'unavailable') {
    commentsError = 'Could not refresh the pull request discussion.'
  } else if (pullDiscussion?.status === 'partial') {
    commentsError = 'Some discussion entries could not be refreshed.'
  }

  return (
    <MarkdownConversationContext.Provider value={onOpenMarkdownConversation}>
      <ItemDetail
        item={item}
        modal={modal}
        detailTitleId={detailTitleId}
        checksLoading={isPull && samePullCheckVersion(item, workspace.loadingPullChecks.get(item.id))}
        comments={loadingDiscussionMarkers ? [] : comments}
        reviews={loadingDiscussionMarkers ? undefined : pullDiscussion?.reviews}
        discussionMarkers={discussionMarkers}
        mergeAction={isPull && item.state === 'open' && item.number !== null && snapshot && workspace.cliVersion && (
          <PullMergeButton
            key={snapshot.repository.id}
            fullName={item.repo}
            repositoryId={snapshot.repository.id}
            number={item.number}
            checks={item.checks}
            onMerge={workspace.mergePullRequest}
          />
        )}
        pullDevelopment={pullDevelopment?.development}
        pullDevelopmentStale={pullDevelopment?.stale}
        issueDetails={issueDetails.details}
        issueDetailsLoading={issueDetails.loading}
        linkedItemPending={pending}
        onOpenRelatedUrl={(url, origin, link) => onOpenRelatedUrl(
          url, origin, link ?? issueDetails.details?.linkedPullRequests?.find(item => item.url === url)
        )}
        commentsLoading={loadingDiscussionMarkers || (isPull && item.number !== null && (!pullDiscussion || pullDiscussion.status === 'loading'))}
        commentsError={commentsError}
        canComment={isIssue}
        onPostComment={async body => {
          if (item.number !== null) {
            await workspace.comment(item.repo, item.number, body)
          }
        }}
        onOpenGitHub={() => workspaceClient.open(item.url)}
        onFilterLabel={onFilterLabel}
        onClose={onClose}
      />
    </MarkdownConversationContext.Provider>
  )
}
