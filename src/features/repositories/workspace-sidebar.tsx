import { useEffect, useMemo, useState } from 'react'
import { BookMarked, Building2, ChevronDown, CircleMinus, Folder, LayoutDashboard, Lock, TerminalSquare, UserRound } from 'lucide-react'

import type { Repository, RepositorySnapshot } from '@/lib/bindings'

import { Button } from '@/components/ui/button'
import { LoadingIcon } from '@/components/ui/loading-icon'
import { cn } from '@/lib/utils'

import { GitIcon } from './git-icon'
import { RateLimitIndicator } from './rate-limit-indicator'
import { RepositoryActions } from './repository-actions'
import { latestRepositoryActivityAt } from './repository-activity'
import { groupRepositories } from './repository-groups'

interface WorkspaceSidebarProps {
  repositories: RepositorySnapshot[]
  active: string | null
  cliVersion: string | null
  syncing: string[]
  excludedRepositories: readonly string[]
  onSetRepositoryExcluded: (fullName: string, excluded: boolean) => void
  onSyncRepository: (fullName: string) => void
  onOpenRepository: (repository: Repository) => void
  onRemoveRepository: (repository: Repository) => void
  onSelect: (name: string | null) => void
  onAdd: () => void
}

const previewSize = 3
const day = 24 * 60 * 60 * 1000
const activityDate = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium',
  timeStyle: 'short'
})

function repositoryActivityColor(activity: number, now: number) {
  if (activity > 0 && now - activity < day) {
    return 'text-(--live)'
  }

  if (activity > 0 && now - activity < 7 * day) {
    return 'text-sky-400'
  }

  return 'text-muted-foreground'
}

const rowStyle = 'flex h-8 min-w-0 items-center gap-2 rounded-md px-2 text-left text-sm font-medium focus-visible:outline-ring'
const viewRowStyle = `${rowStyle} w-full hover:bg-accent aria-[current=page]:bg-accent aria-[current=page]:text-primary`
const rowIconStyle = 'size-3.5 shrink-0'

function groupOwnerIcon(members: readonly RepositorySnapshot[]) {
  const ownerTypes = new Set(members.flatMap(({ repository }) => {
    const type = repository.ownerType
    return type === 'Organization' || type === 'User' ? [type] : []
  }))

  if (ownerTypes.size === 1) {
    return ownerTypes.has('Organization') ? Building2 : UserRound
  }

  return Folder
}

export function WorkspaceSidebar({
  repositories, active, cliVersion, syncing, excludedRepositories, onSelect, onAdd,
  onSetRepositoryExcluded, onSyncRepository, onOpenRepository, onRemoveRepository
}: WorkspaceSidebarProps) {
  const [expandedOwners, setExpandedOwners] = useState<ReadonlySet<string>>(() => new Set())
  const [now, setNow] = useState(Date.now)
  const groups = useMemo(() => groupRepositories(repositories.map(snapshot => ({
    ...snapshot,
    fullName: snapshot.repository.fullName,
    activity: latestRepositoryActivityAt(snapshot)
  }))).map(group => ({
    ...group,
    repositories: group.repositories.sort((left, right) => right.activity - left.activity)
  })), [repositories])

  useEffect(() => {
    const interval = window.setInterval(() => setNow(Date.now()), 60_000)
    return () => window.clearInterval(interval)
  }, [])

  const toggleOwner = (owner: string) => {
    setExpandedOwners(previous => {
      const next = new Set(previous)
      if (next.has(owner)) {
        next.delete(owner)
      } else {
        next.add(owner)
      }

      return next
    })
  }

  const excludedNames = useMemo(() => new Set(excludedRepositories.map(name => name.toLowerCase())), [excludedRepositories])

  return (
    <aside className='flex w-46 shrink-0 flex-col overflow-hidden md:w-64'>
      <nav
        aria-label='Repository views'
        className='min-h-0 flex-1 overflow-y-auto px-2'
      >
        <button
          type='button'
          className={viewRowStyle}
          aria-current={active === null ? 'page' : undefined}
          aria-label='Dashboard'
          onClick={() => onSelect(null)}
        >
          <LayoutDashboard
            aria-hidden='true'
            className={cn(rowIconStyle, 'text-gold')}
          />
          <span className='truncate'>Dashboard</span>
        </button>
        <h2 className='px-2 pt-2.5 pb-1 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase'>Repositories</h2>
        {repositories.length === 0 && <p className='px-2 py-1 text-xs text-muted-foreground'>No repositories added</p>}
        <div className='divide-y divide-border'>
          {groups.map(({ owner, repositories: members }) => {
            const key = owner.toLowerCase()
            const OwnerIcon = groupOwnerIcon(members)
            const expanded = expandedOwners.has(key)
            const visible = expanded ? members : members.slice(0, previewSize)
            const extraCount = members.length - previewSize
            const isSelected = active?.toLowerCase() === key
            const hiddenSelection = !expanded && members.slice(previewSize).find(({ fullName }) => fullName === active)
            const groupId = `repository-group-${key}`
            return (
              <section
                key={key}
                className='flex flex-col gap-px pb-2'
                aria-label={`Repositories for ${owner}`}
              >
                <h3>
                  <button
                    type='button'
                    className={cn(viewRowStyle, 'font-semibold', hiddenSelection && 'bg-accent text-primary')}
                    aria-label={hiddenSelection ? `${owner} repositories, current repository ${hiddenSelection.fullName}` : `${owner} repositories`}
                    aria-current={(isSelected && 'page') || (hiddenSelection && 'location') || undefined}
                    title={owner}
                    onClick={() => onSelect(owner)}
                  >
                    <OwnerIcon
                      aria-hidden='true'
                      className={cn(rowIconStyle, 'text-muted-foreground')}
                    />
                    <span className='min-w-0 flex-1 truncate'>{owner}</span>
                    <span className='min-w-4 shrink-0 text-center text-[10px] font-medium tabular-nums text-muted-foreground'>{members.length}</span>
                  </button>
                </h3>
                <ul
                  id={groupId}
                  className='flex flex-col gap-px'
                >
                  {visible.map(({ repository, alerts, alertsAvailability, activity }) => {
                    const name = repository.fullName.slice(repository.fullName.indexOf('/') + 1)
                    const isSyncing = syncing.includes(repository.fullName)
                    const isExcluded = excludedNames.has(repository.fullName.toLowerCase())
                    const alertCount = alertsAvailability === 'disabled' || alertsAvailability === 'inaccessible' ? 0 : alerts.length
                    const isActive = active === repository.fullName
                    const RepositoryIcon = repository.private ? Lock : BookMarked
                    const StatusIcon = isExcluded ? CircleMinus : RepositoryIcon
                    const activityLabel = activity > 0
                      ? `Last activity ${activityDate.format(activity)}`
                      : 'No cached activity'

                    const metadata: string[] = [activityLabel]
                    if (isSyncing) {
                      metadata.push('syncing')
                    }

                    if (isExcluded) {
                      metadata.push('excluded from Dashboard')
                    }

                    if (alertCount > 0) {
                      metadata.push(`${alertCount} open Dependabot ${alertCount === 1 ? 'alert' : 'alerts'}`)
                    }

                    return (
                      <li
                        key={repository.fullName}
                        className={cn(
                          'group flex min-w-0 items-center rounded-md hover:bg-accent focus-within:bg-accent has-data-popup-open:bg-accent',
                          isActive && 'bg-accent text-primary'
                        )}
                      >
                        <button
                          type='button'
                          aria-current={isActive ? 'page' : undefined}
                          aria-label={[repository.fullName, ...metadata].join(', ')}
                          onClick={() => onSelect(repository.fullName)}
                          title={`${repository.fullName} · ${metadata.join(' · ')}`}
                          className={cn(rowStyle, 'flex-1 aria-[current=page]:font-semibold')}
                        >
                          <LoadingIcon
                            loading={isSyncing}
                            className='text-muted-foreground'
                          >
                            <StatusIcon className={cn('size-3.5', repositoryActivityColor(activity, now))} />
                          </LoadingIcon>
                          <span className='min-w-0 flex-1 truncate'>{name}</span>
                        </button>
                        <RepositoryActions
                          name={repository.fullName}
                          excluded={isExcluded}
                          alertCount={alertCount}
                          canSync={Boolean(cliVersion) && !isSyncing}
                          onSetExcluded={excluded => onSetRepositoryExcluded(repository.fullName, excluded)}
                          onSync={() => onSyncRepository(repository.fullName)}
                          onOpen={() => onOpenRepository(repository)}
                          onRemove={() => onRemoveRepository(repository)}
                        />
                      </li>
                    )
                  })}
                </ul>
                {extraCount > 0 && (
                  <button
                    type='button'
                    className={cn(viewRowStyle, 'text-xs text-muted-foreground hover:text-primary')}
                    aria-label={expanded ? `Show less for ${owner}` : `Show ${extraCount} more ${extraCount === 1 ? 'repository' : 'repositories'} for ${owner}`}
                    aria-controls={groupId}
                    aria-expanded={expanded}
                    onClick={() => toggleOwner(key)}
                  >
                    <ChevronDown
                      aria-hidden='true'
                      className={cn(rowIconStyle, expanded && 'rotate-180')}
                    />
                    {expanded ? 'Show less' : `Show ${extraCount} more`}
                  </button>
                )}
              </section>
            )
          })}
        </div>
      </nav>
      <div className='mx-2 grid shrink-0 gap-2 border-t border-border py-2'>
        <div className='flex items-center gap-1 px-2 py-1 text-xs text-muted-foreground min-[900px]:gap-2'>
          <TerminalSquare className='size-3.5 shrink-0' />
          <span className='shrink-0 whitespace-nowrap'>GitHub CLI</span>
          <span
            className={cn('ml-auto size-1.5 shrink-0 rounded-full bg-(--warning)', cliVersion && 'bg-(--live)')}
            role='img'
            aria-label={cliVersion ? 'Detected' : 'Setup required'}
          />
          {cliVersion && <RateLimitIndicator />}
        </div>
        <Button
          className='w-full min-w-0 gap-1.5 px-2 text-xs md:text-sm'
          variant='gold'
          aria-label='Add repository'
          onClick={onAdd}
        >
          <GitIcon />
          <span className='truncate'>Add repository</span>
        </Button>
      </div>
    </aside>
  )
}
