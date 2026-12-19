import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { RepositoryPickerGroup } from '../repository-picker-group'

describe('RepositoryPickerGroup', () => {
  it('keeps actionable, queued, in-progress and added repositories distinct', () => {
    const markup = renderToStaticMarkup(createElement(RepositoryPickerGroup, {
      owner: 'pack',
      repositories: ['next', 'queued', 'current', 'existing'].map((name, id) => ({
        id,
        fullName: `pack/${name}`,
        description: null,
        url: `https://github.com/pack/${name}`,
        private: false
      })),
      initiallyOpen: true,
      busy: false,
      tracked: new Set(['pack/existing']),
      pending: new Set(['pack/queued', 'pack/current']),
      adding: 'pack/current',
      onAdd: () => {}
    }))

    expect(markup).toContain('aria-disabled="false" aria-label="Add pack/next"')
    expect(markup).toContain('aria-disabled="true" aria-label="pack/queued (queued)"')
    expect(markup).toContain('aria-disabled="true" aria-label="Adding pack/current"')
    expect(markup).toContain('aria-disabled="true" aria-label="pack/existing (added)"')
  })
})
