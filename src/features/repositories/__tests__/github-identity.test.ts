import { describe, expect, it, vi } from 'vitest'

import { cachedGithubIdentity, createGithubIdentityRefresh } from '../github-identity'

describe('GitHub account refresh', () => {
  it('keeps the cached login when verification fails', async () => {
    let identity = cachedGithubIdentity('last-known')
    const refresh = createGithubIdentityRefresh(vi.fn().mockRejectedValue(new Error('Offline')), update => {
      identity = update(identity)
    })

    await refresh()
    expect(identity).toEqual({
      login: 'last-known',
      status: 'stale'
    })
  })

  it('leaves a workspace without cached identity unavailable when offline', async () => {
    let identity = cachedGithubIdentity(null)
    const refresh = createGithubIdentityRefresh(vi.fn().mockRejectedValue(new Error('Offline')), update => {
      identity = update(identity)
    })

    await refresh()
    expect(identity).toEqual({
      login: null,
      status: 'unavailable'
    })
  })

  it('coalesces overlapping refreshes and discards results from before an explicit recheck', async () => {
    let finishInitial!: (login: string) => void
    const initialRequest = new Promise<string>(resolve => {
      finishInitial = resolve
    })

    const lookup = vi.fn<() => Promise<string>>()
      .mockReturnValueOnce(initialRequest)
      .mockResolvedValueOnce('new-account')

    let identity = cachedGithubIdentity('cached-account')
    const published: (string | null)[] = []
    const refresh = createGithubIdentityRefresh(lookup, update => {
      identity = update(identity)
      published.push(identity.login)
    })

    const startup = refresh()
    await Promise.resolve()
    expect(identity).toEqual({
      login: 'cached-account',
      status: 'checking'
    })

    expect(refresh()).toBe(startup)
    expect(refresh()).toBe(startup)
    finishInitial('previous-account')
    await startup

    expect(lookup).toHaveBeenCalledTimes(2)
    expect(published).not.toContain('previous-account')
    expect(identity).toEqual({
      login: 'new-account',
      status: 'available'
    })
  })
})
