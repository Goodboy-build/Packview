import { afterEach, describe, expect, it, vi } from 'vitest'

import type { Repository, RepositoryPage } from '@/lib/bindings'

import { createRepositoryCatalog } from '../repository-catalog'

function repository(id: number, fullName: string): Repository {
  return {
    id,
    fullName,
    description: null,
    private: false,
    url: `https://github.com/${fullName}`
  }
}

function page(repositories: Repository[], nextCursor: string | null = null): RepositoryPage {
  return {
    repositories,
    nextCursor
  }
}

function deferredPage() {
  let resolve!: (page: RepositoryPage) => void
  const promise = new Promise<RepositoryPage>(finish => {
    resolve = finish
  })

  return {
    promise,
    resolve
  }
}

afterEach(() => vi.useRealTimers())

describe('repository catalog', () => {
  it('shares in-flight work, publishes the first page, and deduplicates later entries by ID', async () => {
    const first = repository(1, 'pack/first')
    const second = repository(2, 'pack/second')
    const nextPage = deferredPage()
    const fetch = vi.fn<(cursor: string | null) => Promise<RepositoryPage>>()
      .mockResolvedValueOnce(page([first], '2'))
      .mockReturnValueOnce(nextPage.promise)

    const catalog = createRepositoryCatalog(fetch)
    const unsubscribe = catalog.subscribe(() => undefined)
    const loading = catalog.load()
    expect(catalog.load()).toBe(loading)

    await vi.waitFor(() => expect(fetch).toHaveBeenLastCalledWith('2'))
    expect(catalog.getSnapshot()).toMatchObject({
      repositories: [first],
      loading: true,
      complete: false
    })

    nextPage.resolve(page([first, second]))
    await loading
    expect(catalog.getSnapshot()).toMatchObject({
      repositories: [first, second],
      loading: false,
      complete: true
    })

    unsubscribe()
  })

  it('stops after the in-flight page when closed and resumes at its cursor when reopened', async () => {
    const firstPage = deferredPage()
    const fetch = vi.fn<(cursor: string | null) => Promise<RepositoryPage>>()
      .mockReturnValueOnce(firstPage.promise)
      .mockResolvedValueOnce(page([]))

    const catalog = createRepositoryCatalog(fetch)
    const unsubscribe = catalog.subscribe(() => undefined)
    const loading = catalog.load()
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledExactlyOnceWith(null))
    unsubscribe()

    firstPage.resolve(page([repository(1, 'pack/first')], '2'))
    await loading
    expect(fetch).toHaveBeenCalledTimes(1)

    const reopen = catalog.subscribe(() => undefined)
    await catalog.load()
    expect(fetch).toHaveBeenLastCalledWith('2')
    reopen()
  })

  it('keeps partial results and retries the failed page', async () => {
    const first = repository(1, 'pack/first')
    const fetch = vi.fn<(cursor: string | null) => Promise<RepositoryPage>>()
      .mockResolvedValueOnce(page([first], '2'))
      .mockRejectedValueOnce(new Error('Offline'))
      .mockResolvedValueOnce(page([]))

    const catalog = createRepositoryCatalog(fetch)
    const unsubscribe = catalog.subscribe(() => undefined)
    await catalog.load()
    expect(catalog.getSnapshot()).toMatchObject({
      repositories: [first],
      error: 'Offline',
      complete: false
    })

    await catalog.retry()
    expect(fetch.mock.calls).toEqual([[null], ['2'], ['2']])
    expect(catalog.getSnapshot().complete).toBe(true)
    unsubscribe()
  })

  it('reuses a fresh result and refreshes when requested or expired', async () => {
    vi.useFakeTimers()
    const first = repository(1, 'old/first')
    const updated = repository(2, 'new/second')
    const fetch = vi.fn<(cursor: string | null) => Promise<RepositoryPage>>()
      .mockResolvedValueOnce(page([first]))
      .mockResolvedValue(page([updated]))

    const catalog = createRepositoryCatalog(fetch)
    const unsubscribe = catalog.subscribe(() => undefined)
    await catalog.load()
    await catalog.load()
    expect(fetch).toHaveBeenCalledExactlyOnceWith(null)

    await catalog.load(true)
    expect(catalog.getSnapshot().repositories).toEqual([updated])
    expect(fetch).toHaveBeenCalledTimes(2)
    vi.advanceTimersByTime(5 * 60 * 1000)
    await catalog.load()
    expect(fetch).toHaveBeenCalledTimes(3)
    unsubscribe()
  })
})
