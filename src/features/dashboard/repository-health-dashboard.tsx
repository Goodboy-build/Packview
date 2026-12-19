import { useMemo, useRef, useState } from 'react'
import { Activity, Book, CalendarDays, ChevronDown, ChevronRight, ChevronsUpDown, ChevronUp, CircleDot, GitPullRequest, ShieldAlert, Tag } from 'lucide-react'

import './repository-health-dashboard.css'

import type { DashboardAlertStatus } from './dashboard'
import type { FeedItem, FeedKind, FeedState } from '@/features/overview/feed-items'
import type { VisiblePullCheck } from '@/features/repositories/visible-pull-checks'
import type { Repository } from '@/lib/bindings'

import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { dashboardAlertStatus, type ScopedAlertStatus } from '@/features/overview/dashboard-alert-status'

import { severities } from './dashboard-summary'
import { RecentActivity } from './recent-activity'
import { type RepositoryHealthSort, type RepositoryHealthSortDirection, sortRepositoryHealth, summarizeRepositoryHealthDashboard } from './repository-health'

interface RepositoryHealthDashboardProps {
  repositories: readonly Repository[]
  items: readonly FeedItem[]
  alertsStatus?: readonly ScopedAlertStatus[]
  activity: readonly FeedItem[]
  activityFilterLabel?: string
  selectedItemId?: string | null
  onSelect: (id: string, origin: HTMLButtonElement) => void
  onNavigate: (kind: FeedKind, state?: FeedState) => void
  loadingPullChecks?: ReadonlyMap<string, VisiblePullCheck>
}

const sortLabels: Record<RepositoryHealthSort, string> = {
  severity: 'Highest severity',
  issues: 'Most open issues',
  pulls: 'Most open PRs',
  name: 'Repository name'
}

const ascendingSortLabels = {
  severity: 'Lowest severity',
  issues: 'Fewest open issues',
  pulls: 'Fewest open PRs',
  name: 'Repository name'
}

interface SortOrder {
  key: RepositoryHealthSort
  direction: RepositoryHealthSortDirection
}

interface SortColumnProps {
  column: Exclude<RepositoryHealthSort, 'name'>
  label: string
  shortLabel?: string
  sort: SortOrder
  onSort: (column: Exclude<RepositoryHealthSort, 'name'>) => void
}

function SortColumn({ column, label, shortLabel, sort, onSort }: SortColumnProps) {
  const active = sort.key === column
  const order = sort.direction === 'asc' ? 'ascending' : 'descending'
  const arrow = sort.direction === 'asc' ? ChevronUp : ChevronDown
  const Icon = active ? arrow : ChevronsUpDown
  return (
    <th
      role='columnheader'
      scope='col'
      aria-sort={active ? order : undefined}
    >
      <button
        type='button'
        className='repository-health-sort-column'
        aria-label={label}
        onClick={() => onSort(column)}
      >
        <span className={shortLabel ? 'repository-health-column-full' : undefined}>{label}</span>
        {shortLabel && <span
          className='repository-health-column-short'
          aria-hidden='true'
        >{shortLabel}</span>}
        <Icon aria-hidden='true' />
      </button>
    </th>
  )
}

const formatter = new Intl.NumberFormat()
const alertNotes: Record<DashboardAlertStatus, string> = {
  available: '',
  partial: 'Partial coverage',
  unavailable: 'Unavailable',
  stale: 'Last known',
  disabled: 'Disabled'
}

const severityNames = {
  critical: 'critical',
  high: 'high',
  medium: 'moderate',
  low: 'low',
  unknown: 'unknown'
}

function alertCount(count: number, status: DashboardAlertStatus) {
  if (status === 'disabled' || status === 'unavailable' || (status === 'partial' && !count)) {
    return '—'
  }

  return formatter.format(count)
}

interface MetricBarProps {
  count: number
  max: number
  kind: 'issue' | 'pull'
}

interface TrendProps {
  activity: readonly number[]
  description?: string
  detail?: string
  metric?: boolean
}

function MetricBar({ count, max, kind }: MetricBarProps) {
  return (
    <span
      className='repository-health-load'
      data-kind={kind}
    >
      <span
        className='repository-health-count-bar'
        aria-hidden='true'
        style={{ width: max ? 100 * count / max + '%' : 0 }}
      />
      {formatter.format(count)}
    </span>
  )
}

function Trend({ activity, description, detail, metric = false }: TrendProps) {
  const peak = Math.max(1, ...activity)
  const total = activity.reduce((sum, count) => sum + count, 0)
  const points = activity.map((count, index) => `${2 + 72 * index / (activity.length - 1)},${22 - 20 * count / peak}`).join(' ')
  const count = formatter.format(total)
  const label = description
    ? [description, count, detail].filter(Boolean).join(' · ')
    : `${count} activity items in the last 30 days`

  return (
    <svg
      className={metric ? 'repository-health-sparkline repository-health-metric-trend' : 'repository-health-sparkline'}
      viewBox='0 0 76 24'
      preserveAspectRatio={metric ? 'none' : undefined}
      role='img'
      aria-label={label}
    >
      <title>{label}</title>
      {!metric && (
        <>
          <polygon
            className='repository-health-sparkline-area'
            points={`2,22 ${points} 74,22`}
          />
          <line
            className='repository-health-sparkline-baseline'
            x1='2'
            y1='22'
            x2='74'
            y2='22'
          />
        </>
      )}
      <polyline points={points} />
    </svg>
  )
}

export function RepositoryHealthDashboard({
  repositories, items, alertsStatus, activity, activityFilterLabel, selectedItemId, onSelect, onNavigate, loadingPullChecks
}: RepositoryHealthDashboardProps) {
  const scopeTrigger = useRef<HTMLButtonElement | null>(null)
  const [sort, setSort] = useState<SortOrder>({
    key: 'severity',
    direction: 'desc'
  })

  const [selectedRepository, setSelectedRepository] = useState<string | null>(null)
  const statuses = useMemo(() => new Map(repositories.map(({ fullName }, index) => {
    const status = alertsStatus?.[index]
    return [fullName.toLowerCase(), dashboardAlertStatus(status ? [status] : undefined) ?? 'available']
  })), [alertsStatus, repositories])

  const { rows: summaries, trends } = useMemo(() => summarizeRepositoryHealthDashboard(repositories, items.filter(item => {
    const status = statuses.get(item.repo.toLowerCase())
    return item.kind !== 'alert' || (status !== 'disabled' && status !== 'unavailable')
  })), [items, repositories, statuses])

  const rows = useMemo(() => sortRepositoryHealth(summaries, sort.key, sort.direction), [summaries, sort])
  const scope = rows.find(row => row.repository.fullName === selectedRepository)?.repository.fullName ?? null
  const alertStatus = dashboardAlertStatus(alertsStatus) ?? 'available'
  const totals = summaries.reduce((summary, row) => {
    summary.openIssues += row.openIssues
    summary.openPulls += row.openPulls
    summary.recentReleases += row.recentReleases
    summary.openAlerts += row.openAlerts
    for (const severity of severities) {
      summary[severity] += row.alerts[severity]
    }

    return summary
  }, {
    openIssues: 0,
    openPulls: 0,
    recentReleases: 0,
    openAlerts: 0,
    critical: 0,
    high: 0,
    medium: 0,
    low: 0,
    unknown: 0
  })

  const alertDetail = severities.filter(severity => totals[severity] > 0)
    .map(severity => `${formatter.format(totals[severity])} ${severityNames[severity]}`).join(' · ')

  const metrics = [
    {
      kind: 'issue',
      state: 'open',
      label: 'Open issues',
      value: formatter.format(totals.openIssues),
      note: 'Across included repositories',
      description: 'Issues created in the last 30 days',
      Icon: CircleDot
    },
    {
      kind: 'pull',
      state: 'open',
      label: 'Open pull requests',
      value: formatter.format(totals.openPulls),
      note: 'Includes drafts',
      description: 'Pull requests created in the last 30 days',
      Icon: GitPullRequest
    },
    {
      kind: 'release',
      state: 'all',
      label: 'Releases',
      value: formatter.format(totals.recentReleases),
      note: 'Published in the last 30 days',
      description: 'Releases published in the last 30 days',
      Icon: Tag
    },
    {
      kind: 'alert',
      state: 'open',
      label: 'Open alerts',
      value: alertCount(totals.openAlerts, alertStatus),
      note: alertNotes[alertStatus] || alertDetail || 'Dependabot',
      description: 'Currently open alerts detected in the last 30 days',
      Icon: ShieldAlert
    }
  ] as const

  const currentSortLabel = sort.direction === 'asc' ? ascendingSortLabels[sort.key] : sortLabels[sort.key]
  const selectColumn = (key: Exclude<RepositoryHealthSort, 'name'>) => {
    setSort(previous => ({
      key,
      direction: previous.key === key && previous.direction === 'desc' ? 'asc' : 'desc'
    }))
  }

  const alertChartVisible = alertStatus !== 'disabled' && alertStatus !== 'unavailable'
    && (alertStatus !== 'partial' || totals.openAlerts > 0)

  const maxIssues = Math.max(0, ...rows.map(row => row.openIssues))
  const maxPulls = Math.max(0, ...rows.map(row => row.openPulls))

  return (
    <section
      className='repository-health'
      aria-label='Repository health'
    >
      <header className='repository-health-heading'>
        <div>
          <h2>Repository health</h2>
          <p>Compare backlogs, dependency alerts, and recent activity across your repositories.</p>
        </div>
        <span className='repository-health-period'><CalendarDays aria-hidden='true' /> Last 30 days</span>
      </header>

      <div className='repository-health-metrics'>
        {metrics.map(({ kind, state, label, value, note, description, Icon }) => (
          <button
            type='button'
            className='repository-health-tile'
            data-kind={kind}
            key={kind}
            title={kind === 'release' ? 'Open all releases' : undefined}
            onClick={() => onNavigate(kind, state)}
          >
            <span className='repository-health-tile-label'><Icon aria-hidden='true' /> {label}<ChevronRight aria-hidden='true' /></span>
            <strong>{value}</strong>
            <span className='repository-health-note'>{note}</span>
            {(kind !== 'alert' || alertChartVisible) && (
              <Trend
                activity={trends[kind]}
                description={description}
                detail={kind === 'alert' ? alertNotes[alertStatus] : undefined}
                metric
              />
            )}
            {kind === 'release' && <span className='sr-only'>Opens all releases</span>}
          </button>
        ))}
      </div>

      <div className='repository-health-panels'>
        <section
          className='repository-health-comparison'
          aria-labelledby='repository-comparison-title'
        >
          <header className='repository-health-panel-header'>
            <h3 id='repository-comparison-title'>Repository comparison</h3>
            <DropdownMenu modal={false}>
              <DropdownMenuTrigger
                render={(
                  <Button
                    variant='ghost'
                    className='h-7 gap-1.5 border border-border bg-card px-2 text-[11px] data-popup-open:bg-accent'
                  />
                )}
                aria-label='Sort repositories'
              >
                {currentSortLabel}
                <ChevronDown
                  aria-hidden='true'
                  className='size-3 text-muted-foreground'
                />
              </DropdownMenuTrigger>
              <DropdownMenuContent align='end'>
                <DropdownMenuRadioGroup
                  aria-label='Sort order'
                  value={sort.key}
                  onValueChange={(key: RepositoryHealthSort) => setSort({
                    key,
                    direction: key === 'name' ? 'asc' : 'desc'
                  })}
                >
                  {Object.entries(sortLabels).map(([value, label]) => (
                    <DropdownMenuRadioItem
                      key={value}
                      value={value}
                    >{value === sort.key ? currentSortLabel : label}</DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          </header>
          {rows.length
            ? (
              <div
                className='repository-health-table-scroll'
                role='region'
                aria-label='Repository comparison table'
                tabIndex={0}
              >
                <table
                  role='table'
                  aria-labelledby='repository-comparison-title'
                >
                  <thead role='rowgroup'>
                    <tr role='row'>
                      <th
                        role='columnheader'
                        scope='col'
                        aria-sort={sort.key === 'name' ? 'ascending' : undefined}
                      >Repository</th>
                      <SortColumn
                        column='issues'
                        label='Open issues'
                        shortLabel='Issues'
                        sort={sort}
                        onSort={selectColumn}
                      />
                      <SortColumn
                        column='pulls'
                        label='Open PRs'
                        shortLabel='PRs'
                        sort={sort}
                        onSort={selectColumn}
                      />
                      <SortColumn
                        column='severity'
                        label='Top alerts'
                        sort={sort}
                        onSort={selectColumn}
                      />
                      <th
                        role='columnheader'
                        scope='col'
                        aria-label='30-day activity'
                      >
                        <span className='repository-health-column-full'>30d activity</span>
                        <span
                          className='repository-health-column-short'
                          aria-hidden='true'
                        >30d</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody
                    className='overflow-y-auto'
                    role='rowgroup'
                    aria-label='Repository comparison rows'
                    tabIndex={0}
                  >
                    {rows.map(row => {
                      const { fullName } = row.repository
                      const [owner, name] = fullName.split('/')
                      const pressed = scope === fullName
                      const status = statuses.get(fullName.toLowerCase()) ?? 'available'
                      const count = alertCount(row.openAlerts, status)
                      const topAlert = severities.find(severity => row.alerts[severity] > 0)
                      return (
                        <tr
                          key={fullName}
                          role='row'
                          data-selected={pressed}
                          onClick={event => {
                            const button = event.currentTarget.querySelector<HTMLButtonElement>('.repository-health-repo')
                            scopeTrigger.current = button
                            button?.focus({ preventScroll: true })
                            setSelectedRepository(pressed ? null : fullName)
                          }}
                        >
                          <th
                            role='rowheader'
                            scope='row'
                          >
                            <button
                              type='button'
                              className='repository-health-repo'
                              aria-label={fullName}
                              aria-pressed={pressed}
                            >
                              <Book aria-hidden='true' />
                              <span><small>{owner}</small>{name ?? owner}</span>
                            </button>
                          </th>
                          <td role='cell'><MetricBar
                            count={row.openIssues}
                            max={maxIssues}
                            kind='issue'
                          /></td>
                          <td role='cell'><MetricBar
                            count={row.openPulls}
                            max={maxPulls}
                            kind='pull'
                          /></td>
                          <td role='cell'>
                            {topAlert && count !== '—'
                              ? <span
                                className='repository-health-severity'
                                data-severity={topAlert}
                              >{formatter.format(row.alerts[topAlert])} {severityNames[topAlert]}</span>
                              : <span className='repository-health-note'>{count}</span>}
                            {status !== 'available' && <small className='repository-health-alert-note'>{alertNotes[status]}</small>}
                          </td>
                          <td role='cell'><Trend activity={row.activity} /></td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )
            : <p className='repository-health-empty'>No repositories to compare.</p>}
          <footer className='repository-health-panel-footer'>
            <Activity aria-hidden='true' /> Issues, pull requests, releases and open alerts over the last 30 days
          </footer>
        </section>

        <RecentActivity
          items={activity}
          activityFilterLabel={activityFilterLabel}
          selectedItemId={selectedItemId}
          loadingPullChecks={loadingPullChecks}
          repository={scope}
          onClearScope={() => {
            setSelectedRepository(null)
            scopeTrigger.current?.focus()
          }}
          onSelect={onSelect}
        />
      </div>
    </section>
  )
}
