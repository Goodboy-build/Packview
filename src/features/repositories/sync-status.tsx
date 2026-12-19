import { TriangleAlert } from 'lucide-react'

import type { RepositorySnapshot } from '@/lib/bindings'

interface SyncStatusProps {
  repositories: RepositorySnapshot[]
}

export function SyncStatus({ repositories }: SyncStatusProps) {
  const failures = repositories.flatMap(snapshot => [
    ['Issues', snapshot.issuesStatus.error],
    ['Pull requests', snapshot.pullRequestsStatus.error],
    ['Releases', snapshot.releasesStatus.error],
    ['Dependabot alerts', snapshot.alertsStatus.error],
    ['Issue comments', snapshot.commentsStatus.error]
  ].flatMap(([section, error]) => error
    ? [{
      repository: snapshot.repository.fullName,
      section,
      error
    }]
    : []))

  if (failures.length === 0) {
    return null
  }

  return (
    <details className='max-h-[28vh] shrink-0 overflow-y-auto border-b border-border bg-card px-3 py-2 text-xs text-(--warning)'>
      <summary className='cursor-pointer'>
        <TriangleAlert className='mr-1.5 inline size-3.5 align-middle' />
        {failures.length === 1 ? `${failures[0].section} unavailable` : `${failures.length} sources unavailable`}
      </summary>
      <ul className='mt-2 grid gap-2 pl-4 text-muted-foreground'>
        {failures.map(({ repository, section, error }) => (
          <li
            key={`${repository}/${section}`}
            className='wrap-anywhere'
          >
            <strong className='text-foreground'>{repository} · {section}</strong>
            <p className='mt-0.5 whitespace-pre-wrap'>{error}</p>
          </li>
        ))}
      </ul>
    </details>
  )
}

export function describeSync(repositories: RepositorySnapshot[]): string {
  const timestamps = repositories.flatMap(snapshot => [
    snapshot.issuesStatus.lastSyncedAt,
    snapshot.pullRequestsStatus.lastSyncedAt,
    snapshot.releasesStatus.lastSyncedAt,
    snapshot.alertsStatus.lastSyncedAt,
    snapshot.commentsStatus.lastSyncedAt
  ]).flatMap(timestamp => timestamp ? [Date.parse(timestamp)] : []).filter(Number.isFinite)

  if (timestamps.length === 0) {
    return 'Waiting for first sync'
  }

  const latest = new Date(timestamps.reduce((latest, timestamp) => Math.max(latest, timestamp)))
  return `Last synced ${new Intl.DateTimeFormat(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit'
  }).format(latest)}`
}
