import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import type { FeedItem } from '@/features/overview/feed-items'
import type { IssueComment, PullReviewEntry } from '@/lib/bindings'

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

function renderDetail(comments: IssueComment[], item: FeedItem = issue, reviews?: PullReviewEntry[]) {
  return renderToStaticMarkup(createElement(ItemDetail, {
    item,
    comments,
    reviews,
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

  it('interleaves pull request comments, named reviews and file-line comments without an issue composer', () => {
    const review: PullReviewEntry = {
      id: 'review:1',
      kind: 'review',
      author: 'mona',
      authorAvatarUrl: null,
      body: '',
      url: 'https://github.com/northstar/desktop/pull/42#pullrequestreview-1',
      createdAt: '2026-12-02T11:00:00Z',
      updatedAt: null,
      state: 'APPROVED',
      path: null,
      line: null,
      replyToId: null,
      reviewId: null
    }

    const emptyReview: PullReviewEntry = {
      ...review,
      id: 'review:2',
      author: 'omit-this-empty-review',
      state: 'COMMENTED'
    }

    const line: PullReviewEntry = {
      ...review,
      id: 'line:3',
      kind: 'lineComment',
      createdAt: '2026-12-02T12:00:00Z',
      body: '**Use an early return here.**',
      path: 'src/long-name/file.ts',
      line: 42,
      reviewId: 'review:2'
    }

    const markup = renderDetail([secondComment, firstComment, firstComment], {
      ...issue,
      kind: 'pull'
    }, [line, review, emptyReview])

    expect(markup).toContain('aria-label="Pull request discussion"')
    expect(markup).toContain('4 entries')
    expect(markup).toContain('src/long-name/file.ts:42')
    expect(markup).toContain('<strong>Use an early return here.</strong>')
    expect(markup).toContain('aria-label="Open discussion entry in GitHub"')
    expect(markup).not.toContain('omit-this-empty-review')
    expect(markup).not.toContain('Add a comment')
    expect(markup.indexOf('First reply')).toBeLessThan(markup.indexOf('>Approved<'))
    expect(markup.indexOf('>Approved<')).toBeLessThan(markup.indexOf('Use an early return here.'))
    expect(markup.indexOf('Use an early return here.')).toBeLessThan(markup.indexOf('Second reply'))
  })

  it('avoids an empty timeline or composer for a pull request with no discussion', () => {
    const markup = renderDetail([], {
      ...issue,
      kind: 'pull'
    })

    expect(markup).toContain('No discussion yet.')
    expect(markup).not.toContain('<ol')
    expect(markup).not.toContain('Add a comment')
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
