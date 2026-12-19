import { repositoriesForView, repositoryOwner } from './repository-groups'

export function activityRepositoriesForView<T extends { repository: { fullName: string } }>(
  repositories: T[],
  active: string | null,
  excludedRepositories: readonly string[]
): T[] {
  const scoped = repositoriesForView(repositories, active)
  if (active !== null || excludedRepositories.length === 0) {
    return scoped
  }

  const excluded = new Set(excludedRepositories.map(name => name.toLowerCase()))
  return scoped.filter(({ repository }) => !excluded.has(repository.fullName.toLowerCase()))
}

export function viewAfterRepositoryRemoval<T extends { repository: { fullName: string } }>(
  repositories: T[],
  active: string | null,
  removed: string
): string | null {
  if (active === removed) {
    return null
  }

  if (active?.toLowerCase() === repositoryOwner(removed).toLowerCase()
    && !repositoriesForView(repositories, active).some(({ repository }) => repository.fullName !== removed)) {
    return null
  }

  return active
}
