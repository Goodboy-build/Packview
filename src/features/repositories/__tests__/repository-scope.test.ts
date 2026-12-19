import { describe, expect, it } from 'vitest'

import { activityRepositoriesForView, viewAfterRepositoryRemoval } from '../repository-scope'

describe('activity repositories', () => {
  const hidden = { repository: { fullName: 'Pack/hidden' } }
  const visible = { repository: { fullName: 'Pack/visible' } }

  it('excludes repositories from aggregate activity by case-insensitive name', () => {
    expect(activityRepositoriesForView([hidden, visible], null, ['pack/HIDDEN'])).toEqual([visible])
  })

  it('keeps excluded repositories in owner and individual views', () => {
    expect(activityRepositoriesForView([hidden, visible], 'pack', ['pack/hidden'])).toEqual([hidden, visible])
    expect(activityRepositoriesForView([hidden, visible], 'Pack/hidden', ['pack/hidden'])).toEqual([hidden])
  })

  it('leaves a selected owner view only when its last member is removed', () => {
    expect(viewAfterRepositoryRemoval([hidden, visible], 'pack', 'Pack/hidden')).toBe('pack')
    expect(viewAfterRepositoryRemoval([hidden], 'pack', 'Pack/hidden')).toBeNull()
    expect(viewAfterRepositoryRemoval([hidden], 'other', 'Pack/hidden')).toBe('other')
  })

})
