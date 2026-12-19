export interface GithubIdentity {
  login: string | null
  status: 'checking' | 'available' | 'unavailable' | 'stale'
}

export function cachedGithubIdentity(login: string | null): GithubIdentity {
  return {
    login,
    status: login ? 'stale' : 'unavailable'
  }
}

export function createGithubIdentityRefresh(
  lookup: () => Promise<string>,
  update: (apply: (current: GithubIdentity) => GithubIdentity) => void
) {
  let active: Promise<void> | null = null
  let needsRefresh = false

  async function refresh() {
    update(current => ({
      ...current,
      status: 'checking'
    }))

    try {
      do {
        needsRefresh = false
        let login: string | null = null
        try {
          login = await lookup()
        } catch {
          // A temporary failure leaves the cached account usable offline.
        }

        if (!needsRefresh) {
          update(current => login
            ? {
              login,
              status: 'available'
            }
            : cachedGithubIdentity(current.login))
        }
      } while (needsRefresh)
    } finally {
      active = null
    }
  }

  return () => {
    if (active) {
      needsRefresh = true
      return active
    }

    active = Promise.resolve().then(refresh)
    return active
  }
}
