import { type RefObject, useDeferredValue, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useHotkeys } from 'react-hotkeys-hook'
import { Button } from '@base-ui/react/button'
import { Input } from '@base-ui/react/input'
import {
  ChevronLeft, ChevronRight, CircleDot, GitPullRequest, Inbox, Layers3, LoaderCircle, Search, ShieldAlert, Tag, X
} from 'lucide-react'

import './overview.css'

import type { VisibleIssueMetadata } from '@/features/repositories/visible-issue-metadata'
import type { LinkedPullRequest, Repository } from '@/lib/bindings'

import { Dashboard } from '@/features/dashboard/dashboard'
import { RepositoryHealthDashboard } from '@/features/dashboard/repository-health-dashboard'
import { LabelBadge } from '@/features/detail/label-badge'
import { samePullCheckVersion, type VisiblePullCheck } from '@/features/repositories/visible-pull-checks'

import { dashboardAlertStatus, type ScopedAlertStatus } from './dashboard-alert-status'
import { FeedFilterMenu } from './feed-filter-menu'
import { formatFeedDate } from './feed-format'
import {
  collectFeedFilterOptions, countFeedItems, type FeedItem, type FeedKind, type FeedState, filterFeedByAuthor,
  filterFeedByLabel, filterPersonalFeed, hasIncompletePersonalActivity, kindNames, type PersonalFeedMode, searchFeed, splitFeedStates,
  splitPinnedIssues
} from './feed-items'
import { FeedStatus } from './feed-status'
import { IssueLinkedPulls } from './issue-linked-pulls'
import { PersonalFeedFilter, supportsPersonalFilter } from './personal-feed-filter'
import { PinnedIssueCards } from './pinned-issue-cards'
import { PullRequestChecks } from './pull-request-checks'
import { useVisibleFeedRows, useVisiblePullRows } from './use-visible-pull-rows'

interface OverviewProps {
  items: readonly FeedItem[]
  dashboardRepositories?: readonly Repository[]
  dashboardSelection?: number
  currentLogin?: string | null
  currentLoginStatus?: 'checking' | 'available' | 'unavailable' | 'stale'
  participantStatus?: 'loading' | 'unavailable' | 'complete'
  alertsStatus?: readonly ScopedAlertStatus[]
  allRepositoriesExcluded?: boolean
  initialSync?: 'queued' | 'syncing' | null
  selectedItemId: string | null
  linkedDrawerOpen?: boolean
  labelFilter: { name: string } | null
  labelFilterControl?: RefObject<HTMLButtonElement | null>
  onLabelFilterChange: (name: string | null) => void
  onSelect: (id: string, origin: HTMLButtonElement) => void
  onVisiblePullChecks?: (targets: VisiblePullCheck[]) => void
  issueLinks?: ReadonlyMap<string, readonly LinkedPullRequest[]>
  onOpenLinkedPullRequest?: (link: LinkedPullRequest, origin: HTMLButtonElement) => Promise<void>
  onVisibleIssueMetadata?: (targets: VisibleIssueMetadata[]) => void
  loadingPullChecks?: ReadonlyMap<string, VisiblePullCheck>
}

const categories = [
  {
    id: 'all',
    label: 'All',
    Icon: Layers3
  },
  {
    id: 'issue',
    label: 'Issues',
    Icon: CircleDot
  },
  {
    id: 'pull',
    label: 'Pull requests',
    Icon: GitPullRequest
  },
  {
    id: 'release',
    label: 'Releases',
    Icon: Tag
  },
  {
    id: 'alert',
    label: 'Dependabot',
    Icon: ShieldAlert
  }
] as const

const states = [
  {
    id: 'open',
    label: 'Open'
  },
  {
    id: 'closed',
    label: 'Closed'
  }
] as const

const pageSize = 100

function supportsLabelFilter(kind: FeedKind | 'all') {
  return kind === 'all' || kind === 'issue' || kind === 'pull'
}

export function Overview({
  items, dashboardRepositories, dashboardSelection, currentLogin = null, currentLoginStatus, participantStatus, alertsStatus, allRepositoriesExcluded, initialSync,
  selectedItemId, linkedDrawerOpen = false, labelFilter, labelFilterControl, onLabelFilterChange,
  onSelect, onVisiblePullChecks, loadingPullChecks, issueLinks, onOpenLinkedPullRequest, onVisibleIssueMetadata
}: OverviewProps) {
  const pendingInitialSync = items.length === 0 ? initialSync : null
  const isGlobalDashboard = dashboardRepositories !== undefined
  const [wasGlobalDashboard, setWasGlobalDashboard] = useState(isGlobalDashboard)
  const [previousDashboardSelection, setPreviousDashboardSelection] = useState(dashboardSelection)
  const [query, setQuery] = useState('')
  const deferredQuery = useDeferredValue(query)
  const [personalMode, setPersonalMode] = useState<PersonalFeedMode>('all')
  const [kind, setKind] = useState<FeedKind | 'all'>('all')
  const [state, setState] = useState<Exclude<FeedState, 'all'>>('open')
  const [authorFilter, setAuthorFilter] = useState<string | null>(null)
  const [page, setPage] = useState(0)
  const [previousLabelFilter, setPreviousLabelFilter] = useState(labelFilter)
  const search = useRef<HTMLInputElement>(null)
  const scroll = useRef<HTMLDivElement>(null)
  const categoriesRef = useRef<HTMLDivElement>(null)
  const focusCategory = useRef<FeedKind | null>(null)
  const previousSelection = useRef<string | null>(null)

  if (wasGlobalDashboard !== isGlobalDashboard || previousDashboardSelection !== dashboardSelection) {
    setWasGlobalDashboard(isGlobalDashboard)
    setPreviousDashboardSelection(dashboardSelection)
    if (isGlobalDashboard) {
      setKind('all')
      setState('open')
      setAuthorFilter(null)
      setQuery('')
      setPage(0)
    }
  }

  if (previousLabelFilter !== labelFilter) {
    setPreviousLabelFilter(labelFilter)
    setPage(0)
    if (labelFilter && !supportsLabelFilter(kind)) {
      setKind('all')
      setState('open')
    }
  }

  const hasStateFilter = kind === 'issue' || kind === 'pull'
  const stateFilter = hasStateFilter ? state : 'all'
  const labelName = labelFilter?.name ?? null

  const filterOptions = useMemo(() => hasStateFilter ? collectFeedFilterOptions(items, kind) : null, [hasStateFilter, items, kind])
  const labeledItems = useMemo(() => filterFeedByLabel(items, labelName), [items, labelName])
  const authoredItems = useMemo(() => filterFeedByAuthor(labeledItems, authorFilter), [labeledItems, authorFilter])
  const personalItems = useMemo(() => filterPersonalFeed(authoredItems, personalMode, currentLogin),
    [authoredItems, personalMode, currentLogin])

  const matchingItems = useMemo(() => searchFeed(personalItems, deferredQuery, kind, 'all'), [personalItems, deferredQuery, kind])
  const stateItems = useMemo(() => hasStateFilter ? splitFeedStates(matchingItems) : null, [hasStateFilter, matchingItems])
  const filtered = stateItems ? stateItems[state] : matchingItems

  const incompletePersonalActivity = useMemo(
    () => personalMode === 'my-work' && Boolean(currentLogin) && hasIncompletePersonalActivity(authoredItems, deferredQuery, kind, stateFilter),
    [currentLogin, deferredQuery, authoredItems, kind, personalMode, stateFilter]
  )

  const { pinned, regular } = useMemo(() => splitPinnedIssues(filtered), [filtered])
  const lastPage = Math.max(0, Math.ceil(regular.length / pageSize) - 1)
  const currentPage = Math.min(page, lastPage)
  const start = currentPage * pageSize
  const visible = useMemo(() => regular.slice(start, start + pageSize), [regular, start])
  const showPins = currentPage === 0 && pinned.length > 0
  const alertStatus = dashboardAlertStatus(alertsStatus)
  const alertsDisabled = kind === 'alert' && alertStatus === 'disabled'
  const hasActivityFilters = Boolean(query.trim()) || personalMode !== 'all' || labelFilter !== null || authorFilter !== null
  let noActivityMessage = hasActivityFilters ? 'No matching activity' : 'No activity in this view'
  if (incompletePersonalActivity) {
    noActivityMessage = 'Personal activity is incomplete'
  }

  let participantNote = 'Assignment details may appear after the repository syncs.'
  if (participantStatus === 'loading') {
    participantNote = 'Loading assignment details…'
  } else if (participantStatus === 'unavailable') {
    participantNote = 'Assignment details could not be loaded. Sync the repository to try again.'
  }

  const hasInaccessibleAlerts = alertsStatus?.some(status => status.availability === 'inaccessible') ?? false
  const alertAccessNote = alertStatus === 'unavailable'
    ? 'GitHub does not provide access to Dependabot alerts for this view.'
    : 'GitHub does not provide access to Dependabot alerts for some repositories.'

  const hasDashboardData = Boolean(dashboardRepositories?.length) || items.length > 0 || alertsStatus?.some(status => status.lastSyncedAt
    || status.availability === 'disabled' || status.availability === 'inaccessible')

  const showDashboard = kind === 'all' && currentPage === 0 && !labelFilter && !query.trim()
    && !deferredQuery.trim() && (isGlobalDashboard || !selectedItemId) && !pendingInitialSync && hasDashboardData

  const pullCheckItems = showDashboard && isGlobalDashboard ? filtered : visible
  const modalDetailOpen = linkedDrawerOpen || (isGlobalDashboard && selectedItemId !== null)
  useVisiblePullRows(scroll, pullCheckItems, selectedItemId, !allRepositoriesExcluded && !modalDetailOpen, onVisiblePullChecks)
  const issueTargets = useMemo(() => {
    const targets = new Map<string, VisibleIssueMetadata>()
    for (const { id, kind, number, repo, repositoryId } of showPins ? [...pinned, ...visible] : visible) {
      if (kind === 'issue' && number !== null && repositoryId !== undefined) {
        targets.set(id, {
          id,
          number,
          repo,
          repositoryId
        })
      }
    }

    return targets
  }, [pinned, showPins, visible])

  useVisibleFeedRows(scroll, '[data-issue-row]', issueTargets, selectedItemId,
    Boolean(onVisibleIssueMetadata) && !allRepositoriesExcluded && !modalDetailOpen, onVisibleIssueMetadata)


  const resultCount = hasStateFilter ? filtered.length : regular.length
  let resultsTitle = `${resultCount.toLocaleString()} ${resultCount === 1 ? 'result' : 'results'}`
  if (!hasStateFilter && showPins && regular.length === 0) {
    resultsTitle = `${pinned.length.toLocaleString()} ${pinned.length === 1 ? 'pinned issue' : 'pinned issues'}`
  }

  if (showDashboard && personalMode === 'all') {
    resultsTitle = 'Activity feed'
  } else if (kind === 'alert' && hasInaccessibleAlerts && alertStatus === 'unavailable') {
    resultsTitle = 'Alerts unavailable'
  } else if (alertsDisabled) {
    resultsTitle = 'Dependabot alerts disabled'
  } else if (kind === 'alert' && hasInaccessibleAlerts && filtered.length === 0) {
    resultsTitle = 'Partial alert coverage'
  } else if (pendingInitialSync) {
    resultsTitle = pendingInitialSync === 'queued' ? 'Waiting for first sync' : 'First sync in progress'
  }

  const counts = useMemo(() => {
    const filteredCounts = countFeedItems(personalItems, kind, stateFilter)
    if (authorFilter !== null) {
      const allTabItems = filterPersonalFeed(labeledItems, personalMode, currentLogin)
      filteredCounts.all = countFeedItems(allTabItems, 'all', 'all').all
    }

    if (personalItems === items) {
      return filteredCounts
    }

    const allCounts = countFeedItems(items, kind, stateFilter)
    for (const { id } of categories) {
      if (!supportsPersonalFilter(id, personalMode) || ((authorFilter !== null || labelName !== null) && !supportsLabelFilter(id))) {
        filteredCounts[id] = allCounts[id]
      }
    }

    return filteredCounts
  }, [authorFilter, currentLogin, items, kind, labelName, labeledItems, personalItems, personalMode, stateFilter])

  useHotkeys('meta+f, ctrl+f', () => {
    if (!modalDetailOpen) {
      search.current?.focus()
      search.current?.select()
    }
  }, {
    enableOnFormTags: true,
    enableOnContentEditable: true,
    preventDefault: true,
    useKey: true
  }, [modalDetailOpen])

  useEffect(() => {
    const previous = previousSelection.current
    previousSelection.current = selectedItemId
    if (!modalDetailOpen && !isGlobalDashboard && previous && !selectedItemId && document.activeElement === document.body) {
      const row = scroll.current?.querySelector<HTMLButtonElement>(`[data-item-id="${CSS.escape(previous)}"]`)
      const target = row ?? search.current
      target?.focus()
    }

  }, [isGlobalDashboard, modalDetailOpen, selectedItemId])

  useEffect(() => {
    if (focusCategory.current === kind) {
      focusCategory.current = null
      categoriesRef.current?.querySelector<HTMLButtonElement>(`[data-feed-kind="${kind}"]`)?.focus()
    }
  }, [kind])

  useLayoutEffect(() => {
    if (isGlobalDashboard) {
      scroll.current?.scrollTo(0, 0)
    }
  }, [dashboardSelection, isGlobalDashboard])

  const focusLabelFilter = useEffectEvent(() => {
    if (labelFilter && !modalDetailOpen) {
      labelFilterControl?.current?.focus({ preventScroll: true })
    }
  })

  useLayoutEffect(() => {
    scroll.current?.scrollTo(0, 0)
    focusLabelFilter()
  }, [labelFilter])

  function navigateFromDashboard(nextKind: FeedKind, nextState?: FeedState) {
    focusCategory.current = nextKind
    setPersonalMode('all')
    selectCategory(nextKind, nextState)
  }

  function selectCategory(nextKind: FeedKind | 'all', nextState?: FeedState) {
    if (!supportsPersonalFilter(nextKind, personalMode)) {
      setPersonalMode('all')
    }

    if (labelFilter && !supportsLabelFilter(nextKind)) {
      onLabelFilterChange(null)
    }

    if (nextKind !== 'issue' && nextKind !== 'pull') {
      setAuthorFilter(null)
    }

    setKind(nextKind)
    setState(nextState === 'closed' ? 'closed' : 'open')
    changePage(0)
  }

  function changePage(next: number) {
    setPage(next)
    scroll.current?.scrollTo(0, 0)
  }

  if (allRepositoriesExcluded) {
    return (
      <section
        className='grid min-h-0 min-w-0 flex-1 content-center justify-items-center gap-2 overflow-auto px-4 text-center'
        aria-label='Repository activity'
      >
        <Layers3
          className='mb-1 size-6 text-muted-foreground'
          aria-hidden='true'
        />
        <p className='text-sm font-medium'>No repositories included</p>
        <p className='max-w-sm text-xs text-muted-foreground'>
          Open a repository’s menu in the sidebar and choose “Include in Dashboard”.
        </p>
      </section>
    )
  }

  const pinnedCards = showPins && (
    <PinnedIssueCards
      items={pinned}
      issueLinks={issueLinks}
      selectedItemId={selectedItemId}
      onSelect={onSelect}
      onFilterLabel={onLabelFilterChange}
      onOpenLinkedPullRequest={onOpenLinkedPullRequest}
    />
  )

  return (
    <section
      className='pack-feed flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden'
      aria-label='Repository activity'
    >
      <div className='pack-feed-tools flex flex-col gap-2.5 border-b border-border p-3'>
        <div className='flex items-center gap-2'>
          <div className='relative flex min-w-0 flex-1 items-center'>
            <Search
              aria-hidden='true'
              className='pointer-events-none absolute left-2.5 size-4 text-muted-foreground'
            />
            <Input
              ref={search}
              className='pack-feed-search h-8 w-full rounded-md border border-border pl-8 pr-10 text-[13px]'
              aria-label='Search repository activity'
              placeholder='Search repository activity…'
              value={query}
              onChange={(event) => {
                setQuery(event.target.value)
                changePage(0)
              }}
            />
            {query
              ? (
                <Button
                  className='pack-feed-control absolute right-1.5 grid size-6 place-items-center rounded'
                  aria-label='Clear search'
                  onClick={() => {
                    setQuery('')
                    changePage(0)
                    search.current?.focus()
                  }}
                >
                  <X className='size-3.5' />
                </Button>
              )
              : <kbd className='pointer-events-none absolute right-2 text-[10px] text-muted-foreground'>⌘F</kbd>}
          </div>
          {(kind === 'all' || hasStateFilter) && (
            <PersonalFeedFilter
              value={personalMode}
              currentLogin={currentLogin}
              currentLoginStatus={currentLoginStatus}
              onChange={mode => {
                setPersonalMode(mode)
                changePage(0)
              }}
            />
          )}
        </div>
        {labelFilter && !hasStateFilter && (
          <Button
            ref={labelFilterControl}
            className='pack-feed-control inline-flex h-7 w-fit max-w-full items-center gap-1.5 rounded-md border border-border px-2 text-xs font-medium'
            data-filtered='true'
            aria-label={`Clear label filter: ${labelFilter.name}`}
            title={`Clear label filter: ${labelFilter.name}`}
            onClick={() => {
              onLabelFilterChange(null)
              search.current?.focus()
            }}
          >
            <span className='min-w-0 truncate'>Label: {labelFilter.name}</span>
            <X
              className='size-3.5 shrink-0'
              aria-hidden='true'
            />
          </Button>
        )}
        <div
          role='group'
          aria-label='Activity type'
          ref={categoriesRef}
          className='flex flex-wrap gap-1'
        >
          {categories.map(({ id, label, Icon }) => {
            const showCount = id !== 'alert' || (alertStatus !== 'disabled' && (!hasInaccessibleAlerts || counts.alert > 0))
            return (
              <Button
                className='pack-feed-control pack-feed-tab inline-flex h-7 items-center gap-1.5 rounded px-2 text-xs font-medium'
                key={id}
                data-feed-kind={id}
                aria-pressed={kind === id}
                aria-label={showCount ? `${label} (${counts[id]})` : label}
                onClick={() => {
                  if (kind !== id) {
                    selectCategory(id)
                  } else {
                    changePage(0)
                  }
                }}
              >
                <Icon
                  className='size-3.5'
                  aria-hidden='true'
                />
                <span className={id === 'pull' ? 'pack-feed-full-label' : undefined}>{label}</span>
                {id === 'pull' && <span
                  aria-hidden='true'
                  className='pack-feed-short-label'
                >PRs</span>}
                {showCount && <span className='pack-feed-count tabular-nums'>{counts[id]}</span>}
              </Button>
            )
          })}
        </div>
      </div>
      <div
        className='min-h-0 flex-1 overflow-y-auto overscroll-contain'
        ref={scroll}
        aria-busy={deferredQuery !== query}
      >
        {showDashboard && dashboardRepositories !== undefined && (
          <RepositoryHealthDashboard
            repositories={dashboardRepositories}
            items={items}
            alertsStatus={alertsStatus}
            activity={filtered}
            activityFilterLabel={personalMode === 'my-work' ? 'My work' : undefined}
            selectedItemId={selectedItemId}
            onSelect={onSelect}
            onNavigate={navigateFromDashboard}
            loadingPullChecks={loadingPullChecks}
          />
        )}
        {showDashboard && dashboardRepositories === undefined && (
          <Dashboard
            items={items}
            alertStatus={alertStatus}
            onNavigate={navigateFromDashboard}
          />
        )}
        {!hasStateFilter && pinnedCards}
        <div className='pack-feed-tools sticky top-0 z-[1] flex min-h-8 flex-wrap items-center justify-between gap-x-1 gap-y-1 border-b border-border px-3 py-px text-[11px] text-muted-foreground'>
          <span
            role='status'
            className={hasStateFilter ? 'sr-only' : 'font-medium tabular-nums'}
          >
            {resultsTitle}
          </span>
          {stateItems && filterOptions && (
            <>
              <div
                role='group'
                aria-label='Item state'
                className='flex shrink-0 items-center gap-0.5'
              >
                {states.map(({ id, label }) => (
                  <Button
                    key={id}
                    className='pack-feed-state inline-flex h-7 items-center gap-1 rounded px-1.5 text-xs'
                    aria-pressed={state === id}
                    onClick={() => {
                      setState(id)
                      changePage(0)
                    }}
                  >
                    {label}
                    <span className='rounded-full bg-foreground/10 px-1.5 text-[10px] leading-4 tabular-nums'>{stateItems[id].length.toLocaleString()}</span>
                  </Button>
                ))}
              </div>
              <div
                role='group'
                aria-label='Filter activity'
                className='flex min-w-0 flex-[1_1_9.125rem] justify-end gap-0.5'
              >
                <FeedFilterMenu
                  filter='Author'
                  options={filterOptions.authors}
                  value={authorFilter}
                  onChange={login => {
                    setAuthorFilter(login)
                    changePage(0)
                  }}
                />
                <FeedFilterMenu
                  filter='Label'
                  options={filterOptions.labels}
                  value={labelName}
                  controlRef={labelFilterControl}
                  onChange={onLabelFilterChange}
                />
              </div>
            </>
          )}
        </div>
        {hasStateFilter && pinnedCards}
        {kind === 'alert' && hasInaccessibleAlerts && (
          <p className='border-b border-border px-3 py-2 text-xs text-muted-foreground'>
            {alertAccessNote}
          </p>
        )}
        {(showPins || visible.length > 0) && incompletePersonalActivity && (
          <p className='border-b border-border px-3 py-2 text-xs text-muted-foreground'>{participantNote}</p>
        )}
        {visible.length
          ? (
            <ul aria-label='Activity results'>
              {visible.map((item, index) => {
                const links = item.kind === 'issue' ? issueLinks?.get(item.id) : undefined
                const linkedPulls = links?.length && onOpenLinkedPullRequest
                  ? <IssueLinkedPulls
                    issueRepo={item.repo}
                    links={links}
                    onOpen={onOpenLinkedPullRequest}
                  />
                  : null

                return (
                  <li
                    key={item.id}
                    className='pack-feed-entry relative'
                  >
                    <Button
                      data-issue-row={item.kind === 'issue' ? '' : undefined}
                      className='pack-feed-row min-h-[3.55rem] w-full items-center border-b border-border px-3 py-2 text-left'
                      data-item-id={item.id}
                      data-pull-row={item.kind === 'pull' ? '' : undefined}
                      aria-current={selectedItemId === item.id ? 'true' : undefined}
                      onClick={event => onSelect(item.id, event.currentTarget)}
                      onKeyDown={(event) => {
                        let next: number
                        switch (event.key) {
                          case 'ArrowDown': next = index + 1; break
                          case 'ArrowUp': next = index - 1; break
                          case 'Home': next = 0; break
                          case 'End': next = visible.length - 1; break
                          default: return
                        }

                        event.preventDefault()
                        scroll.current?.querySelectorAll<HTMLButtonElement>('.pack-feed-row')[next]?.focus()
                      }}
                    >
                      <span className='flex min-w-0 items-center gap-3'>
                        <FeedStatus item={item} />
                        <span className='grid min-w-0 flex-1 gap-0.5'>
                          <span className='flex min-w-0 items-center gap-1.5 text-[13px] font-medium'>
                            <span className='truncate'>{item.title}</span>
                          </span>
                          <span className='flex min-w-0 items-center gap-1.5 text-[11px] text-muted-foreground'>
                            <span className='min-w-0 truncate'>{item.repo}</span>
                            {item.number !== null && <span className='shrink-0 font-mono'>#{item.number}</span>}
                            <span aria-hidden='true'>·</span>
                            <span className={item.kind === 'pull' ? 'shrink-0' : 'truncate'}>{item.tag || kindNames[item.kind]}</span>
                            {item.kind === 'pull' && (
                              <PullRequestChecks
                                checks={item.checks}
                                loading={samePullCheckVersion(item, loadingPullChecks?.get(item.id))}
                              />
                            )}
                          </span>
                        </span>
                      </span>
                      <span className='col-start-3 flex items-center gap-3 pl-3'>
                        {item.kind === 'alert' && item.severity && (
                          <span
                            className='pack-feed-severity shrink-0 rounded px-1.5 py-0.5 text-[10px] capitalize'
                            data-severity={item.severity}
                            aria-hidden='true'
                          >{item.severity}</span>
                        )}
                        <time
                          className='pack-feed-date shrink-0 text-[11px] tabular-nums text-muted-foreground'
                          dateTime={item.updatedAt}
                          title={formatFeedDate(item.updatedAt, true)}
                        >
                          {formatFeedDate(item.updatedAt)}
                        </time>
                        {linkedPulls && <span
                          aria-hidden='true'
                          className='w-7 shrink-0'
                        />}
                        <ChevronRight
                          className='size-3.5 shrink-0 text-muted-foreground'
                          aria-hidden='true'
                        />
                      </span>
                    </Button>
                    {(item.kind === 'issue' || item.kind === 'pull') && item.labels.length > 0 && (
                      <div className='pack-feed-labels pointer-events-none relative min-w-0 items-center gap-1 overflow-hidden pl-3 whitespace-nowrap'>
                        {item.labels.slice(0, 2).map(label => (
                          <LabelBadge
                            key={label.name}
                            label={label}
                            onFilter={onLabelFilterChange}
                            truncate
                          />
                        ))}
                      </div>
                    )}
                    {linkedPulls && <div className='pack-feed-linked-pulls'>{linkedPulls}</div>}
                  </li>
                )
              })}
            </ul>
          )
          : !showPins && (kind !== 'alert' || alertStatus !== 'unavailable' || !hasInaccessibleAlerts) && (
            <div
              className='grid min-h-40 content-center justify-items-center gap-2 px-4 text-center data-[fill=true]:h-[calc(100%-2rem)]'
              data-fill={!showDashboard}
            >
              {pendingInitialSync
                ? (
                  <>
                    <LoaderCircle
                      className='mb-1 size-6 text-(--live) motion-safe:animate-spin'
                      aria-hidden='true'
                    />
                    <p className='text-sm font-medium'>
                      {pendingInitialSync === 'queued' ? 'First sync queued' : 'Syncing repository activity'}
                    </p>
                    <p className='text-xs text-muted-foreground'>Activity will appear here as it’s downloaded from GitHub.</p>
                  </>
                )
                : (
                  <>
                    <Inbox
                      className='mb-1 size-6 text-muted-foreground'
                      aria-hidden='true'
                    />
                    <p className='text-sm font-medium'>
                      {alertsDisabled ? 'Dependabot alerts are disabled in this view.' : noActivityMessage}
                    </p>
                    {incompletePersonalActivity
                      ? <p className='text-xs text-muted-foreground'>{participantNote}</p>
                      : !alertsDisabled && hasActivityFilters && (
                        <p className='text-xs text-muted-foreground'>
                          {personalMode !== 'all' && !currentLogin
                            ? 'Sign in with GitHub CLI to use personal filters.'
                            : 'Change the filters to see more activity.'}
                        </p>
                      )}
                  </>
                )}
            </div>
          )}
      </div>
      {lastPage > 0 && (
        <footer className='pack-feed-tools flex items-center justify-between border-t border-border px-3 py-1 text-[11px] text-muted-foreground'>
          <span>{start + 1}–{start + visible.length} of {regular.length.toLocaleString()}</span>
          <div className='flex gap-1'>
            <Button
              className='pack-feed-control grid size-7 place-items-center rounded'
              aria-label='Previous page'
              disabled={currentPage === 0}
              onClick={() => changePage(currentPage - 1)}
            >
              <ChevronLeft className='size-4' />
            </Button>
            <Button
              className='pack-feed-control grid size-7 place-items-center rounded'
              aria-label='Next page'
              disabled={currentPage === lastPage}
              onClick={() => changePage(currentPage + 1)}
            >
              <ChevronRight className='size-4' />
            </Button>
          </div>
        </footer>
      )}
    </section>
  )
}
