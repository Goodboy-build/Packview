import { describe, expect, it } from 'vitest'

import type { PreferenceChange } from '../bindings'

import { changePreference, defaultWorkspacePreferences } from '../workspace-preferences'

describe('changePreference', () => {
  it('applies independent pending changes and toggles repository membership case-insensitively', () => {
    const changes: PreferenceChange[] = [{
      kind: 'excludedRepository',
      fullName: 'Pack/hidden',
      excluded: true
    }, {
      kind: 'detailWidth',
      width: 440
    }, {
      kind: 'excludedRepository',
      fullName: 'pack/HIDDEN',
      excluded: false
    }]

    expect(changes.reduce(changePreference, defaultWorkspacePreferences)).toEqual({
      detailWidth: 440,
      excludedRepositories: []
    })

    expect(defaultWorkspacePreferences.detailWidth).toBeNull()
  })
})
