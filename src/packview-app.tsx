import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import { Dialog } from '@base-ui/react/dialog'
import { ExternalLink, Layers2, LayoutDashboard, RefreshCw, Trash2, X } from 'lucide-react'

import type { Repository } from '@/lib/bindings'

import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { ItemDetail } from '@/features/detail/item-detail'
import { usePullDiscussion } from '@/features/detail/use-pull-discussion'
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
import { useWorkspace } from '@/features/repositories/use-workspace'
import { WorkspaceEmpty } from '@/features/repositories/workspace-empty'
import { WorkspaceLoadingScreen } from '@/features/repositories/workspace-loading-screen'
import { WorkspaceSidebar } from '@/features/repositories/workspace-sidebar'
import { cn } from '@/lib/utils'
import { errorMessage, workspaceClient } from '@/lib/workspace-client'

export function App() {
  const [active, setActive] = useState<string | null>(null)
  const [dashboardSelection, setDashboardSelection] = useState(0)
  const workspace = useWorkspace(active)
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null)
  const detailOrigin = useRef<HTMLButtonElement>(null)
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

  const selected = items.find(item => item.id === selectedItemId)
  if (selectedItemId !== null && !selected) {
    setSelectedItemId(null)
    setDetailClosing(false)
  }

  const selectedSnapshot = visible.find(snapshot => snapshot.repository.fullName === selected?.repo)
  const isPull = selected?.kind === 'pull'
  const pullDiscussion = usePullDiscussion(
    isPull ? selected.repo : null, isPull ? selected.number : null, workspace.repositories, workspace.refreshPullDiscussion
  )

  const comments = selected?.kind === 'issue' || isPull
    ? selectedSnapshot?.comments.filter(comment => comment.issueNumber === selected.number) ?? []
    : []

  let commentsError = isPull ? undefined : selectedSnapshot?.commentsStatus.error ?? undefined
  if (pullDiscussion?.status === 'unavailable') {
    commentsError = 'Could not refresh the pull request discussion.'
  } else if (pullDiscussion?.status === 'partial') {
    commentsError = 'Some discussion entries could not be refreshed.'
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
    finishDetailClose()
    if (name === null) {
      setDashboardSelection(count => count + 1)
    }
  }

  function sync() {
    setDismissedError(null)
    workspace.refreshGithubLogin()
    void workspace.sync(scope.map(snapshot => snapshot.repository.fullName))
  }

  function closeDetail() {
    if (active === null && selectedItemId !== null) {
      setDetailClosing(true)
    } else {
      finishDetailClose()
    }
  }

  function finishDetailClose() {
    setDetailClosing(false)
    setSelectedItemId(null)
  }

  function openRepository(url: string) {
    setOpenError(null)
    void workspaceClient.open(url).catch(reason => setOpenError(errorMessage(reason)))
  }

  return (
    <div className='flex h-full flex-col px-2 pb-2'>
      <header
        data-tauri-drag-region=''
        className='flex h-12 shrink-0 select-none items-center gap-2 pl-[5.5rem] text-sm font-semibold text-primary'
      >
        <RepositoryMark className='pointer-events-none size-4.5' />
        <span className='pointer-events-none'>Packview</span>
      </header>
      <div
        className='flex min-h-0 flex-1 gap-1'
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
              <>
                <RepositoryToolbarAction
                  label='Open repository on GitHub'
                  onClick={() => openRepository(repo.url)}
                >
                  <ExternalLink aria-hidden='true' />
                </RepositoryToolbarAction>
                <RepositoryToolbarAction
                  label='Remove repository'
                  disabled={workspace.busy || viewSyncing}
                  onClick={() => setRemovalTarget(repo)}
                >
                  <Trash2 aria-hidden='true' />
                </RepositoryToolbarAction>
              </>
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
              detailTitleId='item-detail-title'
              returnFocus={() => detailOrigin.current?.isConnected ? detailOrigin.current : null}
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
                  currentLogin={workspace.githubIdentity.login}
                  currentLoginStatus={workspace.githubIdentity.status}
                  participantStatus={workspace.participantStatus(visible)}
                  initialSync={initialSync}
                  allRepositoriesExcluded={active === null && scope.length > 0 && visible.length === 0}
                  alertsStatus={alertsStatus}
                  onSelect={(id, origin) => {
                    detailOrigin.current = origin
                    setDetailClosing(false)
                    setSelectedItemId(id)
                  }}
                  onVisiblePullChecks={workspace.requestVisiblePullChecks}
                  loadingPullChecks={workspace.loadingPullChecks}
                />
              )}
              detail={selected && (
                <ItemDetail
                  key={selected.id}
                  item={selected}
                  modal={active === null}
                  comments={comments}
                  reviews={pullDiscussion?.reviews}
                  commentsLoading={isPull && selected.number !== null && (!pullDiscussion || pullDiscussion.status === 'loading')}
                  commentsError={commentsError}
                  canComment={selected.kind === 'issue'}
                  onPostComment={async body => {
                    if (selected.number !== null) {
                      await workspace.comment(selected.repo, selected.number, body)
                    }
                  }}
                  onOpenGitHub={() => workspaceClient.open(selected.url)}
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
