import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import type { ClosingIssue } from '@/lib/bindings'

import { DevelopmentLinks } from '../pull-development'

const issue: ClosingIssue = {
  repository: 'northstar/tooling',
  number: 31,
  title: 'Validate keyboard navigation across every filtered collection and saved workspace',
  url: 'https://github.com/northstar/tooling/issues/31',
  state: 'CLOSED'
}

describe('PR development links', () => {
  it.each(['open', 'draft'])('describes prospective closing for a %s PR and shows issue state and full reference', state => {
    const markup = renderToStaticMarkup(createElement(DevelopmentLinks, {
      issues: [issue],
      repository: 'northstar/desktop',
      state
    }))

    expect(markup).toContain('aria-label="Issues this pull request may close"')
    expect(markup).not.toContain('>Development<')
    expect(markup).not.toContain('Merging this pull request may close these issues.')
    const row = markup.match(/<button[^>]*>.*?<\/button>/s)?.[0] ?? ''
    expect(row).toContain(issue.title)
    expect(row).toMatch(/class="[^"]*\btruncate\b[^"]*">Validate keyboard navigation/)
    expect(row).toMatch(/sr-only">(?:State:\s*)?closed<\/span>/i)
    expect(row).toMatch(/>northstar\/tooling<\/span><span\b[^>]*>#31<\/span>/)
  })

  it('uses neutral copy for merged PRs and quietly identifies cached data', () => {
    const markup = renderToStaticMarkup(createElement(DevelopmentLinks, {
      issues: [issue],
      repository: 'northstar/desktop',
      state: 'merged',
      stale: true
    }))

    expect(markup).toContain('aria-label="Issues linked to this pull request"')
    expect(markup).toContain('aria-description="Showing saved links."')
    expect(markup).not.toContain('>Issues linked to this pull request.')
    expect(markup).not.toContain('>Showing saved links.')
    expect(markup).not.toContain('may close')
    expect(markup).toContain(issue.title)
  })

  it('shows three unique issues and counts only the remaining unique references', () => {
    const remaining = [32, 33, 34, 35].map(number => ({
      ...issue,
      number,
      title: `Closing issue ${number}`,
      url: `https://github.com/northstar/tooling/issues/${number}`
    }))

    const markup = renderToStaticMarkup(createElement(DevelopmentLinks, {
      issues: [issue, {
        ...issue,
        repository: 'Northstar/TOOLING',
        title: 'Duplicate should not occupy a row'
      }, ...remaining],
      repository: 'northstar/desktop',
      state: 'open'
    }))

    expect(markup).toContain(issue.title)
    expect(markup).toContain('Closing issue 32')
    expect(markup).toContain('Closing issue 33')
    expect(markup).not.toContain('Duplicate should not occupy a row')
    expect(markup).not.toContain('Closing issue 34')
    expect(markup).not.toContain('Closing issue 35')
    expect(markup).toMatch(/<button[^>]*aria-expanded="false"[^>]*>.*?Show 2 more.*?<\/button>/s)
  })

  it('does not render a disclosure for three unique issues', () => {
    const markup = renderToStaticMarkup(createElement(DevelopmentLinks, {
      issues: [issue, {
        ...issue,
        title: 'Duplicated reference'
      }, {
        ...issue,
        number: 32,
        title: 'Closing issue 32',
        url: 'https://github.com/northstar/tooling/issues/32'
      }, {
        ...issue,
        number: 33,
        title: 'Closing issue 33',
        url: 'https://github.com/northstar/tooling/issues/33'
      }],
      repository: 'northstar/desktop',
      state: 'open'
    }))

    expect(markup).toContain('Closing issue 33')
    expect(markup).not.toContain('Duplicated reference')
    expect(markup).not.toContain('aria-expanded')
    expect(markup).not.toContain('Show more')
  })

  it('hides the section for an empty result', () => {
    expect(renderToStaticMarkup(createElement(DevelopmentLinks, {
      issues: [],
      repository: 'northstar/desktop',
      state: 'open'
    }))).toBe('')
  })
})
