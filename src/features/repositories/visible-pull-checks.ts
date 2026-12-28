import type { FeedItem } from '@/features/overview/feed-items'
import type { PullRequestCheckUpdate, RepositorySnapshot } from '@/lib/bindings'

export interface VisiblePullCheck {
  id: string
  repo: string
  repositoryId: number
  number: number
  headSha: string | null
  updatedAt: string
}

export function pullCheckTarget(item?: FeedItem): VisiblePullCheck | null {
  if (item?.kind !== 'pull' || item.number === null || item.repositoryId === undefined) {
    return null
  }

  return {
    id: item.id,
    repo: item.repo,
    repositoryId: item.repositoryId,
    number: item.number,
    headSha: item.headSha ?? null,
    updatedAt: item.updatedAt
  }
}

interface Entry {
  target: VisiblePullCheck
  requestedHead?: string | null
  requestedPullUpdatedAt?: string
  returnedHead?: string | null
}

type PullCheckVersion = {
  repositoryId?: number
  headSha?: string | null
  updatedAt: string
}

export function samePullCheckVersion(left: PullCheckVersion, right?: PullCheckVersion) {
  return right !== undefined && left.repositoryId === right.repositoryId && (left.headSha ?? null) === (right.headSha ?? null)
    && left.updatedAt === right.updatedAt
}

function wasRequested({ target, requestedPullUpdatedAt, requestedHead, returnedHead }: Entry) {
  return requestedPullUpdatedAt === target.updatedAt
    && (requestedHead === target.headSha || returnedHead === target.headSha)
}

export function createVisiblePullCheckQueue() {
  let visible = new Map<string, Entry>()
  const inFlight = new Map<string, VisiblePullCheck>()

  return {
    loadingTargets() {
      const loading = new Map<string, VisiblePullCheck>()
      for (const entry of visible.values()) {
        const { target } = entry
        const request = inFlight.get(target.id)
        if (!wasRequested(entry) || samePullCheckVersion(target, request)) {
          loading.set(target.id, target)
        }
      }

      return loading
    },
    replace(targets: readonly VisiblePullCheck[]) {
      visible = new Map(targets.map(target => {
        const previous = visible.get(target.id)
        if (previous?.target.repositoryId !== target.repositoryId) {
          return [target.id, { target }]
        }

        return [target.id, previous.returnedHead === target.headSha && previous.requestedPullUpdatedAt === target.updatedAt
          ? {
            target,
            requestedHead: target.headSha,
            requestedPullUpdatedAt: target.updatedAt
          }
          : {
            ...previous,
            target
          }]
      }))
    },
    invalidate(repositories: readonly string[]) {
      const names = new Set(repositories)
      for (const entry of visible.values()) {
        if (names.has(entry.target.repo)) {
          entry.requestedHead = undefined
          entry.requestedPullUpdatedAt = undefined
          entry.returnedHead = undefined
        }
      }
    },
    take(blocked: (repo: string) => boolean): VisiblePullCheck[] {
      const batch: VisiblePullCheck[] = []
      for (const entry of visible.values()) {
        const { target } = entry
        if (!wasRequested(entry) && !blocked(target.repo) && (!batch.length || batch[0].repo === target.repo)) {
          batch.push(target)
          inFlight.set(target.id, target)
          entry.requestedHead = target.headSha
          entry.requestedPullUpdatedAt = target.updatedAt
          entry.returnedHead = undefined
        }

        if (batch.length === 20) {
          break
        }
      }

      return batch
    },
    finish(targets: readonly VisiblePullCheck[]) {
      for (const target of targets) {
        if (inFlight.get(target.id) === target) {
          inFlight.delete(target.id)
        }
      }
    },
    acknowledge(target: VisiblePullCheck, update: PullRequestCheckUpdate) {
      const entry = visible.get(target.id)
      if (entry && entry.target.repositoryId === target.repositoryId
        && entry.requestedHead === target.headSha && entry.target.headSha === target.headSha
        && entry.requestedPullUpdatedAt === target.updatedAt && entry.target.updatedAt === target.updatedAt) {
        entry.returnedHead = update.checks.headSha ?? target.headSha
      }
    }
  }
}

export function mergePullRequestChecks(
  snapshot: RepositorySnapshot,
  updates: readonly PullRequestCheckUpdate[]
): RepositorySnapshot {
  const byNumber = new Map(updates.map(update => [update.number, update]))
  let changed = false
  const pullRequests = snapshot.pullRequests.map(pull => {
    const update = byNumber.get(pull.number)
    if (!update) {
      return pull
    }

    const { checks, previousHeadSha } = update
    if ((pull.headSha && pull.headSha !== previousHeadSha && pull.headSha !== checks.headSha)
      || (pull.checks && Date.parse(pull.checks.updatedAt) > Date.parse(checks.updatedAt))) {
      return pull
    }

    changed = true
    return {
      ...pull,
      checks,
      headSha: checks.headSha ?? pull.headSha
    }
  })

  return changed
    ? {
      ...snapshot,
      pullRequests
    }
    : snapshot
}
