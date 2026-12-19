export interface RepositoryGroup<T> {
  owner: string
  repositories: T[]
}

const naturalOrder = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: 'base'
})

export function repositoryOwner(fullName: string) {
  return fullName.split('/', 1)[0]
}

export function groupRepositories<T extends { fullName: string }>(repositories: readonly T[]): RepositoryGroup<T>[] {
  const groups = new Map<string, RepositoryGroup<T>>()
  for (const repository of repositories) {
    const owner = repositoryOwner(repository.fullName)
    const key = owner.toLowerCase()
    const group = groups.get(key)
    if (group) {
      group.repositories.push(repository)
    } else {
      groups.set(key, {
        owner,
        repositories: [repository]
      })
    }
  }

  return [...groups.values()]
    .sort((left, right) => naturalOrder.compare(left.owner, right.owner))
    .map(group => ({
      ...group,
      repositories: group.repositories.sort((left, right) => naturalOrder.compare(
        left.fullName.slice(left.fullName.indexOf('/') + 1),
        right.fullName.slice(right.fullName.indexOf('/') + 1)
      ))
    }))
}

export function repositoriesForView<T extends { repository: { fullName: string } }>(repositories: T[], active: string | null) {
  if (active === null) {
    return repositories
  }

  if (active.includes('/')) {
    return repositories.filter(({ repository }) => repository.fullName === active)
  }

  const owner = active.toLowerCase()
  return repositories.filter(({ repository }) => repositoryOwner(repository.fullName).toLowerCase() === owner)
}
