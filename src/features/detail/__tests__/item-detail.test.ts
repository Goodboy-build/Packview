import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import type { FeedItem } from '@/features/overview/feed-items'
import type { IssueComment } from '@/lib/bindings'

import { ItemDetail } from '../item-detail'

const issue: FeedItem = {
  id: 'northstar/desktop:issue:42',
  repo: 'northstar/desktop',
  kind: 'issue',
  number: 42,
  title: 'Restore focus',
  url: 'https://github.com/northstar/desktop/issues/42',
  body: '**Opening post**',
  author: 'octocat',
  authorAvatarUrl: 'https://avatars.githubusercontent.com/u/1?v=4',
  labels: [],
  state: 'open',
  createdAt: '2026-12-01T10:00:00Z',
  updatedAt: '2026-12-03T10:00:00Z',
  tag: null,
  severity: null
}

const firstComment: IssueComment = {
  id: 1,
  issueNumber: 42,
  body: '*First reply*',
  url: '',
  author: 'mona',
  authorAvatarUrl: 'https://avatars.githubusercontent.com/u/2?v=4',
  createdAt: '2026-12-02T10:00:00Z',
  updatedAt: '2026-12-02T10:00:00Z'
}

const secondComment: IssueComment = {
  ...firstComment,
  id: 2,
  body: '`Second reply`',
  author: 'hubot',
  authorAvatarUrl: undefined,
  createdAt: '2026-12-03T10:00:00Z',
  updatedAt: '2026-12-03T11:00:00Z'
}

function renderDetail(comments: IssueComment[], item: FeedItem = issue) {
  return renderToStaticMarkup(createElement(ItemDetail, {
    item,
    comments,
    canComment: false,
    onPostComment: async () => {},
    onOpenGitHub: async () => {},
    onClose: () => {}
  }))
}

describe('ItemDetail discussion', () => {
  it('renders formatted comments chronologically in a reply-only timeline', () => {
    const markup = renderDetail([secondComment, firstComment])

    const openingPost = '<strong>Opening post</strong>'
    const firstReply = '<em>First reply</em>'
    const secondReply = '<code>Second reply</code>'

    expect(markup).toContain(openingPost)
    expect(markup).toContain(firstReply)
    expect(markup).toContain(secondReply)
    expect(markup.indexOf(openingPost)).toBeLessThan(markup.indexOf('<ol'))
    expect(markup.indexOf(firstReply)).toBeGreaterThan(markup.indexOf('<ol'))
    expect(markup).toContain('opened on <time dateTime="2026-12-01T10:00:00Z"')
    expect(markup.indexOf(firstReply)).toBeLessThan(markup.indexOf(secondReply))
    expect(markup).toContain('>Edited</span>')
  })

  it('shows the description and composer without an empty timeline', () => {
    const markup = renderDetail([])

    expect(markup).toContain('<strong>Opening post</strong>')
    expect(markup).toContain('Add a comment')
    expect(markup).not.toContain('<ol')
    expect(markup).not.toContain('>Discussion')
  })

  it('renders an icon-only GitHub action with an accessible label and tooltip trigger', () => {
    const markup = renderDetail([])
    const trigger = markup.match(/<button[^>]*aria-label="Open in GitHub"[^>]*>[\s\S]*?<\/button>/)?.[0]

    expect(trigger).toContain('data-slot="tooltip-trigger"')
    expect(trigger).toContain('<svg')
    expect(trigger).not.toContain('>Open in GitHub')
  })

})

describe('ItemDetail number copy', () => {
  it.each([
    ['issue', 'Copy issue number'],
    ['pull', 'Copy pull request number']
  ] as const)('adds the accessible number copy action for a %s', (kind, label) => {
    const markup = renderDetail([], {
      ...issue,
      kind
    })

    expect(markup).toContain('>#42</span><button')
    expect(markup).toContain(`aria-label="${label}"`)
    expect(markup).toContain('role="status"')
  })

  it('keeps the Dependabot number visible without a copy action', () => {
    const markup = renderDetail([], {
      ...issue,
      kind: 'alert'
    })

    expect(markup).toContain('>#42</span>')
    expect(markup).not.toContain('Copy issue number')
    expect(markup).not.toContain('Copy pull request number')
  })
})
