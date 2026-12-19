import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import type { ClosingIssue, IssueRelationships } from '@/lib/bindings'

import { IssueDetails, IssueLinkList } from '../issue-details'

const local: ClosingIssue = {
  repository: 'Northstar/Desktop',
  number: 10,
  title: 'Keyboard accessibility',
  state: 'OPEN',
  url: 'https://github.com/northstar/desktop/issues/10'
}

const crossRepository: ClosingIssue = {
  repository: 'northstar/ui',
  number: 27,
  title: 'Publish accessibility helpers',
  state: 'CLOSED',
  url: 'https://github.com/northstar/ui/issues/27'
}

describe('IssueLinkList', () => {
  it('uses short local references and full cross-repository references with accessible states', () => {
    const markup = renderToStaticMarkup(createElement(IssueLinkList, {
      repository: 'northstar/desktop',
      issues: [local, crossRepository]
    }))

    const buttons = Array.from(markup.matchAll(/<button[^>]*>.*?<\/button>/gs), match => match[0])
    expect(buttons).toHaveLength(2)
    expect(buttons[0]).toContain(local.title)
    expect(buttons[0]).toMatch(/sr-only">(?:State:\s*)?open<\/span>/i)
    expect(buttons[0].replace(/<[^>]+>/g, '')).toContain('#10')
    expect(buttons[0]).not.toContain('Northstar/Desktop#10')
    expect(buttons[1]).toContain(crossRepository.title)
    expect(buttons[1]).toMatch(/sr-only">(?:State:\s*)?closed<\/span>/i)
    expect(buttons[1].replace(/<[^>]+>/g, '')).toContain('northstar/ui#27')
    expect(markup).not.toContain('aria-expanded')
  })

  it('marks full link text for overflow measurement without a native button tooltip', () => {
    const markup = renderToStaticMarkup(createElement(IssueLinkList, {
      repository: 'northstar/desktop',
      issues: [crossRepository]
    }))

    const trigger = markup.match(/<button[^>]*>/)?.[0] ?? ''
    expect(trigger).toContain('data-slot="tooltip-trigger"')
    expect(trigger).not.toMatch(/\btitle=/)
    expect(markup).toMatch(/data-detail-link-text=""[^>]*>Publish accessibility helpers<\/span>/)
    expect(markup).toMatch(/data-detail-link-text=""[^>]*>northstar\/ui<\/span>/)
  })
})

describe('IssueDetails blocking links', () => {
  const details: IssueRelationships = {
    checkedAt: '2026-12-01T10:00:00Z',
    unavailable: [],
    projects: [],
    milestone: null,
    relatedIssues: [{
      ...local,
      kind: 'parent'
    }, {
      ...crossRepository,
      kind: 'blockedBy'
    }],
    linkedPullRequests: []
  }

  it('omits the section when only context-chip relationships remain', () => {
    expect(renderToStaticMarkup(createElement(IssueDetails, {
      repository: 'northstar/desktop',
      details
    }))).toBe('')
  })

  it('omits empty loading text when no blocking rows are cached', () => {
    expect(renderToStaticMarkup(createElement(IssueDetails, {
      repository: 'northstar/desktop',
      loading: true
    }))).toBe('')
  })

  it('uses the same three-link preview for issues this issue blocks', () => {
    const blocking = [21, 22, 23, 24].map(number => ({
      ...local,
      kind: 'blocking' as const,
      number,
      title: `Blocking issue ${number}`,
      url: `https://github.com/northstar/desktop/issues/${number}`
    }))

    const markup = renderToStaticMarkup(createElement(IssueDetails, {
      repository: 'northstar/desktop',
      details: {
        ...details,
        relatedIssues: [...(details.relatedIssues ?? []), ...blocking]
      }
    }))

    expect(markup).toContain('aria-label="Issues this issue blocks"')
    expect(markup).toContain('Blocking issue 21')
    expect(markup).toContain('Blocking issue 23')
    expect(markup).not.toContain('Blocking issue 24')
    expect(markup).not.toContain(local.title)
    expect(markup).toContain('Show 1 more')
  })

  it('keeps cached blocking links visible during loading and on refresh failure', () => {
    const blocking = {
      ...crossRepository,
      kind: 'blocking' as const
    }

    const refreshing = renderToStaticMarkup(createElement(IssueDetails, {
      repository: 'northstar/desktop',
      details: {
        ...details,
        relatedIssues: [blocking]
      },
      loading: true
    }))

    expect(refreshing).toContain('aria-label="Issues this issue blocks"')
    expect(refreshing).toContain(blocking.title)
    expect(refreshing).not.toContain('Refreshing issue details')
    expect(refreshing).not.toContain('Checking…')

    const failed = renderToStaticMarkup(createElement(IssueDetails, {
      repository: 'northstar/desktop',
      details: {
        ...details,
        relatedIssues: [blocking],
        unavailable: ['relatedIssues']
      }
    }))

    expect(failed).toContain(blocking.title)
    expect(failed).toContain('Some issue details could not be refreshed.')
  })
})
