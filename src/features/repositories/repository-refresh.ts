const maxConcurrentRefreshes = 2
const maxPreparationWave = 10
const preparationLifetime = 55_000

export interface RefreshRequest {
  startedAt: number
  batchable: boolean
  preparation?: {
    startedAt: number
    ready: Promise<void>
  }
}

export function nextRepositoryRefreshWave(
  pending: ReadonlyMap<string, RefreshRequest>,
  active: ReadonlySet<string>,
  locked: ReadonlySet<string>,
  now: number,
  priority?: string | null
) {
  const capacity = maxConcurrentRefreshes - active.size
  const dispatch: string[] = []
  const prepare: string[] = []
  if (capacity <= 0) {
    return {
      dispatch,
      prepare
    }
  }

  const eligible = [...pending.keys()].filter(name => !locked.has(name) && !active.has(name))
  const prioritized = priority && eligible.includes(priority)
    ? [priority, ...eligible.filter(name => name !== priority)]
    : eligible

  function needsPreparation(request: RefreshRequest | undefined) {
    const preparation = request?.preparation
    return !preparation || now - preparation.startedAt >= preparationLifetime
  }

  dispatch.push(...prioritized.slice(0, capacity))
  const unprepared = dispatch.filter(name => needsPreparation(pending.get(name)))
  prepare.push(...unprepared)
  if (unprepared.some(name => pending.get(name)?.batchable)) {
    for (const name of prioritized.slice(dispatch.length)) {
      if (prepare.length === maxPreparationWave) {
        break
      }

      const request = pending.get(name)
      if (!request?.batchable) {
        break
      }

      if (needsPreparation(request)) {
        prepare.push(name)
      }
    }
  }

  return {
    dispatch,
    prepare
  }
}
