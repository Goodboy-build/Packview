import { describe, expect, it } from 'vitest'

import { groupRepositories, repositoriesForView } from '../repository-groups'

const names = ['org10/project10', 'my-user/private', 'Org10/project2', 'org2/project']
const repositories = names.map(fullName => ({ fullName }))

describe('groupRepositories', () => {
  it('groups owners case-insensitively and sorts owners and repositories naturally', () => {
    const groups = groupRepositories(repositories)
    expect(groups.map(group => group.owner)).toEqual(['my-user', 'org2', 'org10'])
    expect(groups[2].repositories).toEqual([repositories[2], repositories[0]])
    expect(repositories.map(repository => repository.fullName)).toEqual(names)
  })
})

describe('repositoriesForView', () => {
  const snapshots = repositories.map(repository => ({ repository }))

  it('selects only the repositories for the chosen owner', () => {
    expect(repositoriesForView(snapshots, 'ORG10')).toEqual([snapshots[0], snapshots[2]])
  })

  it('supports selecting a specific repository or all repositories', () => {
    expect(repositoriesForView(snapshots, null)).toBe(snapshots)
    expect(repositoriesForView(snapshots, 'my-user/private')).toEqual([snapshots[1]])
    expect(repositoriesForView(snapshots, 'pruned/missing')).toEqual([])
  })
})
