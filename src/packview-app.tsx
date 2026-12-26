import { type ReactNode, useCallback, useEffect, useEffectEvent, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Dialog } from '@base-ui/react/dialog'
import { ExternalLink, Layers2, LayoutDashboard, RefreshCw, X } from 'lucide-react'

import type { ConversationReference, LinkedConversation } from '@/features/detail/linked-conversation'
import type { FeedItem } from '@/features/overview/feed-items'
import type { LinkedPullRequest, Repository } from '@/lib/bindings'

import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { findLinkedConversation, linkedConversationItem } from '@/features/detail/linked-conversation'
import { Overview } from '@/features/overview/overview'
import { useActivityItems } from '@/features/overview/use-activity-items'
import { scopedAlertStatuses } from '@/features/repositories/alert-status'
import { DetailSplit } from '@/features/repositories/detail-split'
import { getInitialSync } from '@/features/repositories/initial-sync'
import { repositoriesForView } from '@/features/repositories/repository-groups'
import { RepositoryMark } from '@/features/repositories/repository-mark'
import { RepositoryPicker } from '@/features/repositories/repository-picker'
import { activityRepositoriesForView, viewAfterRepositoryRemoval } from '@/features/repositories/repository-scope'
import { describeSync, SyncStatus } from '@/features/repositories/sync-status'
import { useVisibleIssueLinks } from '@/features/repositories/use-visible-issue-links'
import { useWorkspace } from '@/features/repositories/use-workspace'
import { pullCheckTarget } from '@/features/repositories/visible-pull-checks'
import { WorkspaceEmpty } from '@/features/repositories/workspace-empty'
import { WorkspaceItemDetail } from '@/features/repositories/workspace-item-detail'
import { WorkspaceLoadingScreen } from '@/features/repositories/workspace-loading-screen'
import { WorkspaceSidebar } from '@/features/repositories/workspace-sidebar'
import { cn } from '@/lib/utils'
import { errorMessage, workspaceClient } from '@/lib/workspace-client'

// Match the side-by-side layout in detail-split.css.
const wideDetailPaneQuery = '(min-width: 1000px)'

export function App() {
  const [active, setActive] = useState<string | null>(null)
  const [dashboardSelection, setDashboardSelection] = useState(0)
  const workspace = useWorkspace(active)
  const { repositories, sync: syncRepositories } = workspace
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null)
  const [labelFilter, setLabelFilter] = useState<{ name: string } | null>(null)
  const [linkedSelection, setLinkedSelection] = useState<{
    target: LinkedConversation
    placeholder?: FeedItem
  } | null>(null)

  const detailOrigin = useRef<HTMLElement>(null)
  const labelFilterControl = useRef<HTMLButtonElement>(null)
  const returnFocusToLabelFilter = useRef(false)
  const drawerTitleId = useId()
  const [detailClosing, setDetailClosing] = useState(false)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [pickerAddError, setPickerAddError] = useState<string | null>(null)
  const [removalTarget, setRemovalTarget] = useState<Repository | null>(null)
  const [workspaceVisible, setWorkspaceVisible] = useState(false)
  const [dismissedError, setDismissedError] = useState<string | null>(null)
  const [openError, setOpenError] = useState<string | null>(null)
  const scope = useMemo(() => repositoriesForView(workspace.repositories, active), [active, workspace.repositories])
  const visible = useMemo(
    () => activityRepositoriesForView(workspace.repositories, active, workspace.preferences.excludedRepositories),
    [active, workspace.repositories, workspace.preferences.excludedRepositories]
  )

  const dashboardRepositories = useMemo(
    () => active === null ? visible.map(snapshot => snapshot.repository) : undefined,
    [active, visible]
  )

  const alertsStatus = useMemo(
    () => scopedAlertStatuses(visible, workspace.syncErrors).map((status, index) => ({
      ...status,
      availability: visible[index].alertsAvailability
    })),
    [visible, workspace.syncErrors]
  )

  useEffect(() => {
    if (workspaceVisible || workspace.loading) {
      return
    }

    let revealFrame = 0
    const paintFrame = requestAnimationFrame(() => {
      revealFrame = requestAnimationFrame(() => setWorkspaceVisible(true))
    })

    return () => {
      cancelAnimationFrame(paintFrame)
      cancelAnimationFrame(revealFrame)
    }
  }, [workspace.loading, workspaceVisible])

  const items = useActivityItems(visible)
  const repo = active?.includes('/') ? visible[0]?.repository : undefined
  const ScopeIcon = active === null ? LayoutDashboard : Layers2
  let syncAction = 'Sync all repositories'
  if (repo) {
    syncAction = 'Sync repository'
  } else if (active) {
    syncAction = `Sync repositories for ${active}`
  }

  const issueLinks = useVisibleIssueLinks(workspace.repositories)
  const linkedSnapshot = linkedSelection && workspace.repositories.find(snapshot =>
    snapshot.repository.id === linkedSelection.target.repositoryId
    && snapshot.repository.fullName === linkedSelection.target.repo)

  const cachedLinkedItem = linkedSelection && linkedSnapshot
    ? linkedConversationItem(linkedSelection.target, [linkedSnapshot])
    : undefined

  const selected = items.find(item => item.id === selectedItemId)
  const linkedItem = cachedLinkedItem ?? (linkedSnapshot ? linkedSelection?.placeholder : undefined)
  const linkedItemPending = Boolean(linkedSelection?.placeholder && linkedItem && !cachedLinkedItem)
  const drawerItem = linkedItem ?? (active === null ? selected : undefined)
  const checkedDetail = linkedItem ? cachedLinkedItem : selected
  const publishDetailChecks = useEffectEvent(() => workspace.requestDetailPullChecks(pullCheckTarget(checkedDetail)))
  useLayoutEffect(() => {
    publishDetailChecks()
  }, [checkedDetail?.id, checkedDetail?.repositoryId, checkedDetail?.headSha, checkedDetail?.updatedAt])

  if (selectedItemId !== null && !selected) {
    setSelectedItemId(null)
  }

  if (linkedSelection && !linkedItem) {
    setLinkedSelection(null)
  }

  if (!drawerItem && detailClosing) {
    setDetailClosing(false)
  }

  const viewSyncing = scope.some(snapshot => workspace.syncing.includes(snapshot.repository.fullName))
  const viewQueued = scope.some(snapshot => workspace.queued.includes(snapshot.repository.fullName))
  const canSync = scope.some(({ repository }) => !workspace.syncing.includes(repository.fullName) && !workspace.queued.includes(repository.fullName))
  const initialSync = getInitialSync(visible, workspace.syncing, workspace.queued)
  let syncLabel = describeSync(scope)
  if (viewQueued) {
    syncLabel = 'Queued for sync'
  }

  if (viewSyncing) {
    syncLabel = 'Syncing…'
  }

  const syncError = visible.flatMap(({ repository }) => {
    const message = workspace.syncErrors[repository.fullName]
    return message ? [`${repository.fullName} · ${message}`] : []
  }).join('\n')

  const error = pickerAddError ?? openError ?? (workspace.error !== dismissedError ? workspace.error : null)

  function openPicker() {
    setPickerAddError(null)
    setPickerOpen(true)
  }

  function select(name: string | null) {
    setActive(name)
    setSelectedItemId(null)
    setLinkedSelection(null)
    setDetailClosing(false)
    if (name === null) {
      setLabelFilter(null)
      setDashboardSelection(count => count + 1)
    }
  }

  function sync() {
    setDismissedError(null)
    workspace.refreshGithubLogin()
    void workspace.sync(scope.map(snapshot => snapshot.repository.fullName))
  }

  function closeDetail() {
    if (drawerItem) {
      setDetailClosing(true)
    } else {
      setSelectedItemId(null)
    }
  }

  function finishDetailClose() {
    setDetailClosing(false)
    if (active === null || (returnFocusToLabelFilter.current && !window.matchMedia(wideDetailPaneQuery).matches)) {
      setSelectedItemId(null)
    }

    setLinkedSelection(null)
  }

  function changeLabelFilter(name: string | null) {
    // Applying a label starts at the first page even when the name stays the same.
    setLabelFilter(name === null ? null : { name })
  }

  function filterFromDetail(name: string) {
    changeLabelFilter(name)
    if (drawerItem || !window.matchMedia(wideDetailPaneQuery).matches) {
      returnFocusToLabelFilter.current = Boolean(drawerItem)
      closeDetail()
    }
  }

  function returnDetailFocus() {
    if (returnFocusToLabelFilter.current) {
      return labelFilterControl.current
    }

    return detailOrigin.current?.isConnected ? detailOrigin.current : null
  }

  function openRepository(url: string) {
    setOpenError(null)
    void workspaceClient.open(url).catch(reason => setOpenError(errorMessage(reason)))
  }

  const presentLinkedConversation = useCallback((
    url: string, origin?: HTMLElement, reference?: ConversationReference, link?: LinkedPullRequest
  ) => {
    const target = findLinkedConversation(url, repositories, reference)
    if (!target) {
      return false
    }

    const item = linkedConversationItem(target, repositories)
    let placeholder: FeedItem | undefined
    if (!item && target.kind === 'pull' && link?.number === target.number) {
      placeholder = {
        id: `${target.repo}:pull:${target.number}`,
        repositoryId: target.repositoryId,
        repo: target.repo,
        kind: 'pull',
        number: target.number,
        title: link.title,
        url,
        body: null,
        author: null,
        labels: [],
        state: link.draft ? 'draft' : link.state.toLowerCase(),
        createdAt: '',
        updatedAt: '',
        tag: null,
        severity: null
      }
    }

    const destination = item ?? placeholder
    if (!destination) {
      return false
    }

    const currentItem = drawerItem ?? selected
    if (currentItem?.id === destination.id) {
      return true
    }

    if (!drawerItem && origin) {
      detailOrigin.current = origin
    }

    returnFocusToLabelFilter.current = false
    setDetailClosing(false)
    setLinkedSelection({
      target,
      placeholder
    })

    if (placeholder && navigator.onLine) {
      syncRepositories([target.repo])
    }

    return true
  }, [drawerItem, selected, repositories, syncRepositories])

  const openMarkdownConversation = useCallback((url: string, reference?: ConversationReference, origin?: HTMLElement) =>
    presentLinkedConversation(url, origin, reference), [presentLinkedConversation])

  async function openRelatedUrl(url: string, origin?: HTMLElement, link?: LinkedPullRequest) {
    if (!presentLinkedConversation(url, origin, undefined, link)) {
      await workspaceClient.open(url)
    }
  }

  async function openLinkedPullRequest(link: LinkedPullRequest, origin: HTMLButtonElement) {
    setOpenError(null)
    try {
      await openRelatedUrl(link.url, origin, link)
    } catch (reason) {
      setOpenError(errorMessage(reason))
    }
  }

  return (
    <div className='flex h-full flex-col pr-2 pb-2'>
      <header
        data-tauri-drag-region=''
        className='flex h-12 shrink-0 select-none items-center gap-2 pl-22 text-lg font-semibold text-primary'
      >
        <RepositoryMark className='pointer-events-none size-[26px]' />
        <span className='pointer-events-none'>Packview</span>
      </header>
      <div
        className='flex min-h-0 flex-1'
        inert={!workspaceVisible}
      >
        <WorkspaceSidebar
          repositories={workspace.repositories}
          active={active}
          cliVersion={workspace.cliVersion}
          syncing={workspace.syncing}
          excludedRepositories={workspace.preferences.excludedRepositories}
          onSelect={select}
          onSetRepositoryExcluded={(fullName, excluded) => {
            setDismissedError(null)
            workspace.updatePreferences({
              kind: 'excludedRepository',
              fullName,
              excluded
            })
          }}
          onSyncRepository={fullName => {
            workspace.refreshGithubLogin()
            workspace.sync([fullName])
          }}
          onOpenRepository={repository => openRepository(repository.url)}
          onRemoveRepository={setRemovalTarget}
          onAdd={openPicker}
        />
        <main className='relative flex min-w-0 flex-1 flex-col overflow-hidden rounded-[10px] border border-border bg-background shadow-md shadow-black/25'>
          <div className='flex min-h-11 shrink-0 items-center gap-2 border-b border-border bg-card px-3'>
            <ScopeIcon className='size-4 shrink-0 text-muted-foreground' />
            <h1 className='min-w-0 flex-1 truncate text-sm font-semibold'>{active ?? 'Dashboard'}</h1>
            {scope.length > 0 && (
              <span
                role='status'
                className='sr-only shrink-0 text-xs text-muted-foreground sm:not-sr-only'
              >
                {syncLabel}
              </span>
            )}
            {repo && (
              <RepositoryToolbarAction
                label='Open repository on GitHub'
                onClick={() => openRepository(repo.url)}
              >
                <ExternalLink aria-hidden='true' />
              </RepositoryToolbarAction>
            )}
            {scope.length > 0 && (
              <div className='flex shrink-0 items-center'>
                <RepositoryToolbarAction
                  label={syncAction}
                  disabled={!canSync}
                  onClick={sync}
                >
                  <RefreshCw
                    aria-hidden='true'
                    className={cn(viewSyncing && 'motion-safe:animate-spin')}
                  />
                </RepositoryToolbarAction>
              </div>
            )}
          </div>
          {error && !pickerOpen && (
            <div
              role='alert'
              className='flex shrink-0 items-center gap-2 border-b border-border bg-card px-3 py-1 text-xs text-destructive'
            >
              <p className='max-h-24 flex-1 overflow-y-auto whitespace-pre-wrap wrap-anywhere'>{error}</p>
              <Button
                variant='ghost'
                size='icon'
                aria-label='Dismiss error'
                onClick={() => {
                  setPickerAddError(null)
                  setOpenError(null)
                  setDismissedError(workspace.error)
                }}
              >
                <X />
              </Button>
            </div>
          )}
          {syncError && (
            <p
              role='alert'
              className='max-h-24 shrink-0 overflow-y-auto border-b border-border bg-card px-3 py-2 text-xs whitespace-pre-wrap wrap-anywhere text-(--warning)'
            >
              {syncError}
            </p>
          )}
          <SyncStatus repositories={visible} />
          {!workspace.loading && workspace.repositories.length === 0 && (
            <WorkspaceEmpty
              busy={workspace.busy}
              cliVersion={workspace.cliVersion}
              onAdd={openPicker}
              onCheckCli={() => {
                setDismissedError(null)
                void workspace.checkCli()
              }}
            />
          )}
          {workspace.repositories.length > 0 && (
            <DetailSplit
              overlay={active === null}
              closing={detailClosing}
              onClose={closeDetail}
              onCloseComplete={finishDetailClose}
              detailTitleId={drawerTitleId}
              drawerItemId={drawerItem?.id}
              returnFocus={returnDetailFocus}
              preferredWidth={workspace.preferences.detailWidth}
              onResize={width => {
                setDismissedError(null)
                workspace.updatePreferences({
                  kind: 'detailWidth',
                  width
                })
              }}
              overview={(
                <Overview
                  items={items}
                  dashboardRepositories={dashboardRepositories}
                  dashboardSelection={dashboardSelection}
                  selectedItemId={selected?.id ?? null}
                  linkedDrawerOpen={Boolean(linkedItem)}
                  labelFilter={labelFilter}
                  labelFilterControl={labelFilterControl}
                  onLabelFilterChange={changeLabelFilter}
                  currentLogin={workspace.githubIdentity.login}
                  currentLoginStatus={workspace.githubIdentity.status}
                  participantStatus={workspace.participantStatus(visible)}
                  initialSync={initialSync}
                  allRepositoriesExcluded={active === null && scope.length > 0 && visible.length === 0}
                  alertsStatus={alertsStatus}
                  onSelect={(id, origin) => {
                    detailOrigin.current = origin
                    returnFocusToLabelFilter.current = false
                    setDetailClosing(false)
                    setLinkedSelection(null)
                    setSelectedItemId(id)
                  }}
                  onVisiblePullChecks={workspace.requestVisiblePullChecks}
                  onVisibleIssueMetadata={issueLinks.requestVisibleIssueMetadata}
                  issueLinks={issueLinks.issueLinks}
                  onOpenLinkedPullRequest={openLinkedPullRequest}
                  loadingPullChecks={workspace.loadingPullChecks}
                />
              )}
              detail={selected && (
                <WorkspaceItemDetail
                  key={selected.id}
                  item={selected}
                  workspace={workspace}
                  modal={active === null}
                  detailTitleId={active === null ? drawerTitleId : undefined}
                  publishIssueDetails={issueLinks.publishIssueDetails}
                  onOpenRelatedUrl={openRelatedUrl}
                  onOpenMarkdownConversation={openMarkdownConversation}
                  onFilterLabel={filterFromDetail}
                  onClose={closeDetail}
                />
              )}
              linkedDetail={linkedItem && (
                <WorkspaceItemDetail
                  key={linkedItem.id}
                  item={linkedItem}
                  workspace={workspace}
                  modal
                  detailTitleId={drawerTitleId}
                  pending={linkedItemPending}
                  publishIssueDetails={issueLinks.publishIssueDetails}
                  onOpenRelatedUrl={openRelatedUrl}
                  onOpenMarkdownConversation={openMarkdownConversation}
                  onFilterLabel={filterFromDetail}
                  onClose={closeDetail}
                />
              )}
            />
          )}
        </main>
      </div>
      <RepositoryPicker
        open={pickerOpen}
        busy={workspace.busy}
        tracked={workspace.repositories.map(snapshot => snapshot.repository.fullName)}
        onOpenChange={next => {
          setPickerAddError(null)
          setPickerOpen(next)
        }}
        onRefresh={workspace.refreshGithubLogin}
        onAdd={workspace.add}
        onAdded={select}
        onBackgroundFailure={message => {
          setPickerAddError(current => current ? `${current}\n${message}` : message)
        }}
      />
      <Dialog.Root
        open={removalTarget !== null}
        onOpenChange={open => {
          if (!open) {
            setRemovalTarget(null)
          }
        }}
      >
        <Dialog.Portal>
          <Dialog.Backdrop className='fixed inset-0 z-30 bg-black/60' />
          <Dialog.Popup className='fixed top-1/2 left-1/2 z-40 w-[min(26rem,calc(100%-2rem))] -translate-1/2 rounded-xl border border-border bg-card p-4 shadow-2xl shadow-black/60'>
            <Dialog.Title className='text-base font-semibold'>Remove repository?</Dialog.Title>
            <Dialog.Description className='mt-2 text-sm leading-5 wrap-anywhere text-muted-foreground'>
              Packview will stop tracking {removalTarget?.fullName} and remove its local cache.
            </Dialog.Description>
            <div className='mt-4 flex justify-end gap-2'>
              <Dialog.Close render={<Button variant='ghost' />}>Cancel</Dialog.Close>
              <Button
                variant='gold'
                disabled={workspace.busy || workspace.syncing.includes(removalTarget?.fullName ?? '')}
                onClick={() => {
                  if (removalTarget) {
                    setDismissedError(null)
                    const target = removalTarget.fullName
                    setRemovalTarget(null)
                    void workspace.remove(target, () => {
                      setActive(current => viewAfterRepositoryRemoval(workspace.repositories, current, target))
                    })
                  }
                }}
              >
                Remove
              </Button>
            </div>
          </Dialog.Popup>
        </Dialog.Portal>
      </Dialog.Root>
      <WorkspaceLoadingScreen exiting={workspaceVisible} />
    </div>
  )
}

interface RepositoryToolbarActionProps {
  label: string
  disabled?: boolean
  onClick: () => void
  children: ReactNode
}

function RepositoryToolbarAction({ label, disabled, onClick, children }: RepositoryToolbarActionProps) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={(
          <Button
            variant='ghost'
            size='icon'
            className='aria-disabled:opacity-50'
            disabled={disabled}
            focusableWhenDisabled
          />
        )}
        aria-label={label}
        onClick={onClick}
      >
        {children}
      </TooltipTrigger>
      <TooltipContent side='bottom'>{label}</TooltipContent>
    </Tooltip>
  )
}
