import type { PullRequestCheckState } from '@/lib/bindings'

export type CheckTone = 'success' | 'failure' | 'pending' | 'neutral' | 'unknown' | 'stale'

const jobOrder: Record<CheckTone, number> = {
  failure: 0,
  pending: 1,
  unknown: 1,
  neutral: 2,
  success: 3,
  stale: 1
}

function describePullRequestCheck(state: string): { label: string, tone: CheckTone } {
  switch (state.toUpperCase()) {
    case 'SUCCESS': return {
      label: 'Passed',
      tone: 'success'
    }
    case 'FAILURE':
    case 'ERROR': return {
      label: 'Failed',
      tone: 'failure'
    }
    case 'TIMED_OUT': return {
      label: 'Timed out',
      tone: 'failure'
    }
    case 'STARTUP_FAILURE': return {
      label: 'Startup failure',
      tone: 'failure'
    }
    case 'ACTION_REQUIRED': return {
      label: 'Action required',
      tone: 'failure'
    }
    case 'IN_PROGRESS': return {
      label: 'In progress',
      tone: 'pending'
    }
    case 'QUEUED': return {
      label: 'Queued',
      tone: 'pending'
    }
    case 'PENDING': return {
      label: 'Pending',
      tone: 'pending'
    }
    case 'REQUESTED': return {
      label: 'Requested',
      tone: 'pending'
    }
    case 'WAITING': return {
      label: 'Waiting',
      tone: 'pending'
    }
    case 'SKIPPED': return {
      label: 'Skipped',
      tone: 'neutral'
    }
    case 'NEUTRAL': return {
      label: 'Neutral',
      tone: 'neutral'
    }
    case 'CANCELLED': return {
      label: 'Cancelled',
      tone: 'unknown'
    }
    case 'STALE': return {
      label: 'Stale',
      tone: 'unknown'
    }
    default: return {
      label: 'Unknown',
      tone: 'unknown'
    }
  }
}

export function summarizePullRequestChecks(checks?: PullRequestCheckState | null) {
  if (!checks || checks.status === 'noChecks' || !checks.jobs.length) {
    return null
  }

  const jobs = checks.jobs.map(job => ({
    ...job,
    ...describePullRequestCheck(job.state)
  })).sort((a, b) => jobOrder[a.tone] - jobOrder[b.tone])

  const passed = jobs.filter(job => job.tone === 'success').length
  const total = jobs.length
  const stale = checks.status === 'unavailable'
  let tone: CheckTone = 'neutral'
  if (stale) {
    tone = 'stale'
  } else if (passed === total) {
    tone = 'success'
  } else if (jobs.some(job => job.tone === 'failure')) {
    tone = 'failure'
  } else if (jobs.some(job => job.tone === 'pending')) {
    tone = 'pending'
  } else if (jobs.some(job => job.tone === 'unknown')) {
    tone = 'unknown'
  }

  return {
    jobs,
    passed,
    total,
    stale,
    tone
  }
}
