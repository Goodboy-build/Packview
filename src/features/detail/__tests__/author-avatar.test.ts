import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { AuthorAvatar, avatarInitials } from '../author-avatar'

describe('AuthorAvatar', () => {
  it('renders initials before fetching any image', () => {
    const html = renderToStaticMarkup(createElement(AuthorAvatar, {
      login: 'octo-cat',
      avatarUrl: 'https://example.test/untrusted'
    }))

    expect(html).toContain('>OC</span>')
    expect(html).toContain('aria-hidden="true"')
    expect(html).not.toContain('example.test')
  })

  it('handles simple logins and missing authors', () => {
    expect(avatarInitials('octocat')).toBe('OC')
    expect(avatarInitials('x')).toBe('X')
    expect(avatarInitials(null)).toBe('?')
  })
})
