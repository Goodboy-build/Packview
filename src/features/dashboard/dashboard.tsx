import { Button } from '@base-ui/react/button'
import { ChevronRight, CircleDot, GitPullRequest, ShieldAlert, Tag } from 'lucide-react'

import './dashboard.css'

import type { FeedItem, FeedKind, FeedState } from '@/features/overview/feed-items'

import { severities, summarizeDashboard } from './dashboard-summary'

export type DashboardAlertStatus = 'available' | 'partial' | 'unavailable' | 'stale' | 'disabled'

interface DashboardProps {
  items: readonly FeedItem[]
  alertStatus?: DashboardAlertStatus
  onNavigate: (kind: FeedKind, state?: FeedState) => void
}

interface DailyBarsProps {
  counts: number[]
  days: Date[]
  peak: number
  label: string
}

const shortDate = new Intl.DateTimeFormat(undefined, {
  month: 'short',
  day: 'numeric'
})

const countFormat = new Intl.NumberFormat()

function total(counts: readonly number[]) {
  return counts.reduce((sum, count) => sum + count, 0)
}

function DailyBars({ counts, days, peak, label }: DailyBarsProps) {
  const highest = Math.max(...counts)
  const busiest = days[counts.lastIndexOf(highest)]
  const description = highest
    ? `${label}. Peak of ${highest} on ${shortDate.format(busiest)}.`
    : `${label}. No activity in this period.`

  return (
    <svg
      className='dashboard-trend'
      viewBox='0 0 120 26'
      preserveAspectRatio='none'
      role='img'
      aria-label={description}
    >
      {counts.map((count, index) => {
        const height = count ? Math.max(2, 26 * count / peak) : 1
        return (
          <rect
            key={days[index].getTime()}
            className={count ? 'dashboard-day' : 'dashboard-day-empty'}
            x={index * 4}
            y={26 - height}
            width='3'
            height={height}
          >
            <title>{shortDate.format(days[index])} · {countFormat.format(count)} {label.toLowerCase()}</title>
          </rect>
        )
      })}
    </svg>
  )
}

const alertNotes: Record<DashboardAlertStatus, string> = {
  available: '',
  partial: 'Partial coverage',
  unavailable: 'Unavailable',
  stale: 'Last known',
  disabled: 'Disabled'
}

export function Dashboard({ items, alertStatus = 'available', onNavigate }: DashboardProps) {
  const { days, trends, alerts, openIssues, openPulls, openAlerts, peak } = summarizeDashboard(items)
  const showAlerts = alertStatus !== 'unavailable' && alertStatus !== 'disabled'
  const alertCount = (!showAlerts || (alertStatus === 'partial' && openAlerts === 0)) ? '—' : countFormat.format(openAlerts)
  const visibleSeverities = showAlerts ? severities.filter(severity => alerts[severity] > 0) : []

  const activity = [
    {
      kind: 'issue',
      label: 'Open issues',
      metric: openIssues,
      count: total(trends.issue),
      unit: 'issues created',
      Icon: CircleDot
    },
    {
      kind: 'pull',
      label: 'Open pull requests',
      metric: openPulls,
      count: total(trends.pull),
      unit: 'pull requests created',
      Icon: GitPullRequest
    },
    {
      kind: 'release',
      label: 'Releases',
      metric: total(trends.release),
      count: total(trends.release),
      unit: 'releases published',
      Icon: Tag
    }
  ] as const

  return (
    <section
      className='dashboard'
      aria-label='Repository summary'
    >
      <div className='dashboard-period'>
        <h2>Last 30 days</h2>
        <span>{shortDate.format(days[0])} – {shortDate.format(days.at(-1)!)}</span>
        {peak > 0 && <span className='dashboard-scale'>Daily bars · 0–{countFormat.format(peak)}</span>}
      </div>
      <div className='dashboard-grid'>
        {activity.map(({ kind, label, metric, count, unit, Icon }) => (
          <Button
            key={kind}
            className={`dashboard-metric dashboard-${kind}`}
            onClick={() => onNavigate(kind, kind === 'release' ? 'all' : 'open')}
          >
            <span className='dashboard-label'>
              <Icon aria-hidden='true' />
              {kind === 'pull'
                ? (
                  <>
                    <span className='dashboard-label-full'>{label}</span>
                    <span
                      className='dashboard-label-short'
                      aria-hidden='true'
                    >Open PRs</span>
                  </>
                )
                : label}
              <ChevronRight
                className='dashboard-chevron'
                aria-hidden='true'
              />
            </span>
            <span className='dashboard-value'>{countFormat.format(metric)}</span>
            <DailyBars
              counts={trends[kind]}
              days={days}
              peak={peak}
              label={unit}
            />
            <span className='dashboard-context'>
              {kind === 'release' ? 'Published in period' : `${countFormat.format(count)} created in period`}
            </span>
          </Button>
        ))}
        <Button
          className='dashboard-metric dashboard-alert'
          onClick={() => onNavigate('alert')}
        >
          <span className='dashboard-label'>
            <ShieldAlert aria-hidden='true' />
            Open alerts
            <ChevronRight
              className='dashboard-chevron'
              aria-hidden='true'
            />
          </span>
          <span className='dashboard-alert-value'>
            <span className='dashboard-value'>{alertCount}</span>
            {alertNotes[alertStatus] && <span className='dashboard-context'>{alertNotes[alertStatus]}</span>}
          </span>
          <span
            className='dashboard-severity-bar'
            aria-hidden='true'
          >
            {visibleSeverities.map(severity => (
              <span
                key={severity}
                data-severity={severity}
                style={{ flexGrow: alerts[severity] }}
              />
            ))}
          </span>
          <span className='dashboard-context dashboard-severity-legend'>
            {visibleSeverities.map(severity => (
              <span
                key={severity}
                data-severity={severity}
              >
                {countFormat.format(alerts[severity])} {severity === 'medium' ? 'moderate' : severity}
              </span>
            ))}
            {!visibleSeverities.length && 'Dependabot'}
          </span>
        </Button>
      </div>
    </section>
  )
}
