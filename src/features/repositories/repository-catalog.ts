import type { Repository, RepositoryPage } from '@/lib/bindings'

import { errorMessage, workspaceClient } from '@/lib/workspace-client'

const cacheTtlMs = 5 * 60 * 1000

interface CatalogSnapshot {
  repositories: readonly Repository[]
  loading: boolean
  complete: boolean
  error: string | null
}

export function createRepositoryCatalog(fetchPage: (cursor: string | null) => Promise<RepositoryPage>) {
  let snapshot: CatalogSnapshot = {
    repositories: [],
    loading: false,
    complete: false,
    error: null
  }

  let entries = new Map<number, Repository>()
  let startedAt: number | null = null
  let cursor: string | null = null
  let pending: Promise<void> | null = null
  const visited = new Set<string>()
  const listeners = new Set<() => void>()

  function update(patch: Partial<CatalogSnapshot>) {
    snapshot = {
      ...snapshot,
      ...patch
    }

    listeners.forEach(listener => listener())
  }

  async function loadPages() {
    try {
      while (listeners.size > 0) {
        const page = await fetchPage(cursor)
        if (page.nextCursor !== null && (page.nextCursor === cursor || visited.has(page.nextCursor))) {
          throw new Error('GitHub returned a repeated repository page.')
        }

        if (cursor === null) {
          entries = new Map()
        } else {
          visited.add(cursor)
        }

        for (const repository of page.repositories) {
          entries.set(repository.id, repository)
        }

        cursor = page.nextCursor
        update({
          repositories: [...entries.values()],
          complete: cursor === null
        })

        if (cursor === null) {
          break
        }
      }
    } catch (error) {
      update({ error: errorMessage(error) })
    } finally {
      pending = null
      update({ loading: false })
    }
  }

  function load(force = false): Promise<void> {
    if (pending) {
      return pending
    }

    const expired = startedAt === null || Date.now() - startedAt >= cacheTtlMs
    if (!force && !expired && (snapshot.complete || snapshot.error)) {
      return Promise.resolve()
    }

    if (force || expired) {
      cursor = null
      visited.clear()
      startedAt = Date.now()
    }

    pending = Promise.resolve().then(loadPages)
    update({
      loading: true,
      complete: false,
      error: null
    })

    return pending
  }

  return {
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    load,
    retry() {
      if (snapshot.error) {
        update({ error: null })
      }

      return load()
    }
  }
}

export const repositoryCatalog = createRepositoryCatalog(workspaceClient.list)
