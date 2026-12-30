import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import type { FeedItem } from '@/features/overview/feed-items'
import type { DiscussionMarker, IssueComment, IssueRelationships, PullReviewEntry } from '@/lib/bindings'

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

const issueRelationships: IssueRelationships = {
  checkedAt: '2026-12-03T10:00:00Z',
  unavailable: [],
  projects: [{
    title: 'Release planning',
    url: 'https://github.com/orgs/northstar/projects/8',
    status: 'In progress'
  }],
  milestone: {
    title: 'Public beta milestone',
    url: 'https://github.com/northstar/desktop/milestone/2',
    state: 'open',
    dueOn: null
  },
  relatedIssues: [{
    kind: 'subIssue',
    number: 31,
    title: 'Update cross-repository navigation',
    state: 'CLOSED',
    url: 'https://github.com/northstar/ui/issues/31',
    repository: 'northstar/ui',
    updatedAt: '2026-12-02T10:00:00Z',
    private: true
  }, {
    kind: 'parent',
    number: 11,
    title: 'Keyboard accessibility',
    state: 'OPEN',
    url: 'https://github.com/northstar/desktop/issues/11',
    repository: 'northstar/desktop'
  }, {
    kind: 'blockedBy',
    number: 27,
    title: 'Publish accessibility helpers',
    state: 'CLOSED',
    url: 'https://github.com/northstar/ui/issues/27',
    repository: 'northstar/ui'
  }, {
    kind: 'blockedBy',
    number: 33,
    title: 'Confirm focus behavior',
    state: 'OPEN',
    url: 'https://github.com/northstar/desktop/issues/33',
    repository: 'northstar/desktop'
  }, {
    kind: 'blocking',
    number: 45,
    title: 'Verify the application release',
    state: 'OPEN',
    url: 'https://github.com/northstar/desktop/issues/45',
    repository: 'northstar/desktop'
  }, {
    kind: 'subIssue',
    number: 29,
    title: 'Remember the focus target',
    state: 'OPEN',
    url: 'https://github.com/northstar/desktop/issues/29',
    repository: 'northstar/desktop'
  }],
  linkedPullRequests: [{
    number: 54,
    title: 'Fix focus restoration',
    state: 'MERGED',
    draft: false,
    url: 'https://github.com/northstar/desktop/pull/54',
    repository: 'northstar/desktop'
  }],
  mentionedIn: [{
    kind: 'issue',
    number: 73,
    title: 'Improve focus announcements',
    repository: 'northstar/desktop',
    url: 'https://github.com/northstar/desktop/issues/73',
    state: 'CLOSED',
    draft: false,
    private: false,
    referencedAt: '2026-12-02T14:00:00Z'
  }, {
    kind: 'pull',
    number: 93,
    title: 'Refine focus restoration across long filtered workspace search results',
    repository: 'northstar/ui',
    url: 'https://github.com/northstar/ui/pull/93',
    state: 'OPEN',
    draft: true,
    private: true,
    referencedAt: '2026-12-03T14:00:00Z'
  }]
}

function renderDetail(
  comments: IssueComment[],
  item: FeedItem = issue,
  reviews?: PullReviewEntry[],
  linkedItemPending = false,
  issueDetails?: IssueRelationships,
  issueDetailsLoading = false,
  discussionMarkers?: readonly DiscussionMarker[]
) {
  return renderToStaticMarkup(createElement(ItemDetail, {
    item,
    comments,
    reviews,
    linkedItemPending,
    issueDetails,
    issueDetailsLoading,
    discussionMarkers,
    canComment: false,
    onPostComment: async () => {},
    onOpenGitHub: async () => {},
    onFilterLabel: () => {},
    onClose: () => {}
  }))
}

function issueByline(markup: string) {
  const opening = markup.indexOf('opened on')
  return markup.slice(opening, markup.indexOf('</div>', opening))
}

it.each([
  [['SUCCESS', 'SUCCESS'], 'CI: Passed', 'success'],
  [['SUCCESS', 'SUCCESS', 'IN_PROGRESS'], 'CI: 2/3', 'pending'],
  [['SUCCESS', 'FAILURE'], 'CI: 1/2', 'failure']
] as const)('shows pull request CI beside the status for %j', (states, label, tone) => {
  const pull: FeedItem = {
    ...issue,
    kind: 'pull',
    checks: {
      headSha: 'head',
      status: 'ready',
      checkedAt: issue.updatedAt,
      updatedAt: issue.updatedAt,
      jobs: states.map(state => ({
        name: state,
        workflow: null,
        state
      }))
    }
  }

  const markup = renderDetail([], pull)
  expect(markup).toMatch(/data-tone="positive"[\s\S]*?>open<\/span><\/span><span[^>]*data-slot="pull-request-checks-badge"/)
  expect(markup).toContain(`data-tone="${tone}"`)
  expect(markup).toContain(`>${label}</span>`)
  expect(renderDetail([], {
    ...pull,
    kind: 'issue'
  })).not.toContain('pull-request-checks-badge')

  expect(renderDetail([], pull, undefined, true)).not.toContain('pull-request-checks-badge')
})

it('offers label filters in issue and pull request details and leaves release tags passive', () => {
  const labels = [{
    name: 'dependencies',
    color: null
  }]

  for (const kind of ['issue', 'pull'] as const) {
    const markup = renderDetail([], {
      ...issue,
      kind,
      labels
    })

    expect(markup).toMatch(/<button[^>]*aria-label="Filter activity by label dependencies"[^>]*>dependencies<\/button>/)
  }

  const release = renderDetail([], {
    ...issue,
    kind: 'release',
    number: null,
    tag: 'dependencies'
  })

  expect(release).not.toContain('Filter activity by label')
  expect(release).toContain('>dependencies</span>')
})

describe('ItemDetail issue relationships', () => {
  it('orders project, parent, blocker and milestone chips before labels without repeating them in metadata', () => {
    const markup = renderDetail([firstComment], {
      ...issue,
      labels: [{
        name: 'focus-test-label',
        color: null
      }]
    }, undefined, false, issueRelationships)

    const project = markup.indexOf('Release planning')
    const status = markup.indexOf('In progress')
    const parent = markup.indexOf('Keyboard accessibility')
    const firstBlocker = markup.indexOf('Publish accessibility helpers')
    const secondBlocker = markup.indexOf('Confirm focus behavior')
    const milestone = markup.indexOf('Public beta milestone')
    const labels = markup.indexOf('focus-test-label')
    expect(markup).toContain('aria-label="Issue badges"')

    expect(project).toBeGreaterThan(-1)
    expect(project).toBeLessThan(status)
    expect(status).toBeLessThan(parent)
    expect(parent).toBeLessThan(firstBlocker)
    expect(firstBlocker).toBeLessThan(secondBlocker)
    expect(secondBlocker).toBeLessThan(milestone)
    expect(milestone).toBeLessThan(labels)
    expect(markup).toMatch(/Milestone:.*?Public beta milestone/s)
    expect(markup).toMatch(/Parent:.*?Keyboard accessibility/s)
    const badgeStart = markup.indexOf('aria-label="Issue badges"')
    const badgeEnd = markup.indexOf('</ul>', badgeStart)
    const badges = markup.slice(badgeStart, badgeEnd)
    const blockerButtons = Array.from(badges.matchAll(/<button[^>]*>.*?<\/button>/gs), match => match[0])
      .filter(button => button.includes('Blocked by:'))

    expect(blockerButtons).toHaveLength(2)
    expect(blockerButtons[0]).toContain('Publish accessibility helpers')
    expect(blockerButtons[0]).toMatch(/data-detail-link-text=""[^>]*>.*?Publish accessibility helpers/s)
    expect(blockerButtons[0]).toMatch(/State:\s*closed/i)
    expect(blockerButtons[1]).toContain('Confirm focus behavior')
    expect(blockerButtons[1]).toMatch(/State:\s*open/i)
    const description = markup.indexOf('aria-label="Description"')
    const blockingRows = markup.slice(badgeEnd, description)
    expect(description).toBeGreaterThan(badgeEnd)
    expect(blockingRows).not.toContain('Release planning')
    expect(blockingRows).not.toContain('Keyboard accessibility')
    expect(blockingRows).not.toContain('Publish accessibility helpers')
    expect(blockingRows).not.toContain('Confirm focus behavior')
    expect(blockingRows).not.toContain('Public beta milestone')
    expect(blockingRows).toContain('aria-label="Issues this issue blocks"')
    expect(blockingRows).toContain('Verify the application release')
    expect(markup).not.toContain('aria-label="Issue details"')
  })

  it('hides the project, parent, blocker and milestone chips when their data is missing', () => {
    const markup = renderDetail([], issue, undefined, false, {
      ...issueRelationships,
      projects: null,
      milestone: null,
      relatedIssues: null,
      mentionedIn: undefined
    })

    expect(markup).not.toContain('Release planning')
    expect(markup).not.toContain('Parent:')
    expect(markup).not.toContain('Blocked by:')
    expect(markup).not.toContain('Public beta milestone')
    expect(markup).not.toContain('aria-label="Issue badges"')
    expect(markup).not.toContain('>Sub-issues<')
    expect(markup).not.toContain('>Mentioned in<')
  })

  it('keeps the feed milestone during a cold refresh without restoring it after a verified empty response', () => {
    const cachedMilestone = {
      title: 'Cached milestone',
      url: 'https://github.com/northstar/desktop/milestone/1',
      state: 'open',
      dueOn: null
    }

    const item = {
      ...issue,
      milestone: cachedMilestone
    }

    const cold: IssueRelationships = {
      ...issueRelationships,
      checkedAt: null,
      milestone: null
    }

    const refreshing = renderDetail([], item, undefined, false, cold, true)
    const milestoneButton = Array.from(refreshing.matchAll(/<button[^>]*>.*?<\/button>/gs), match => match[0])
      .find(button => button.includes('Cached milestone'))

    expect(milestoneButton).toContain('Milestone:')

    const verified: IssueRelationships = {
      ...cold,
      checkedAt: issueRelationships.checkedAt
    }

    expect(renderDetail([], item, undefined, false, verified)).not.toContain('Cached milestone')
    expect(renderDetail([], item, undefined, false, verified, true)).not.toContain('Cached milestone')
  })

  it('places sub-issues and mentions between description and comments in their own disclosures', () => {
    const markup = renderDetail([secondComment, firstComment], issue, undefined, false, issueRelationships)
    const description = markup.indexOf('aria-label="Description"')
    const subIssues = markup.indexOf('>Sub-issues<')
    const mentions = markup.indexOf('>Mentioned in<')
    const comments = markup.indexOf('aria-label="Issue comments"')

    expect(description).toBeGreaterThan(-1)
    expect(description).toBeLessThan(subIssues)
    expect(subIssues).toBeLessThan(mentions)
    expect(mentions).toBeLessThan(comments)

    const children = markup.slice(markup.lastIndexOf('<button', subIssues), mentions)
    expect(children).toMatch(/aria-expanded="true"[^>]*aria-controls="([^"]+)".*?<ul[^>]*id="\1"/s)
    expect(children).toContain('role="list"')
    expect(children.split('</button>')[0]).toContain('>2</span>')
    expect(children.indexOf('>Hide closed<')).toBeGreaterThan(children.indexOf('</button>'))
    expect(children).toMatch(/role="switch"[^>]*aria-checked="false"/)
    const childRows = children.slice(children.indexOf('<ul'))
    const childButtons = Array.from(childRows.matchAll(/<button[^>]*>.*?<\/button>/gs), match => match[0])
    expect(childButtons).toHaveLength(2)
    expect(childButtons[0]).toContain('Update cross-repository navigation')
    expect(childButtons[0]).toMatch(/>northstar\/ui<wbr\/><span\b[^>]*>#31</)
    expect(childButtons[0]).toContain('class="sr-only">closed</span>')
    expect(childButtons[0]).toContain('Private repository')
    expect(childButtons[0]).toContain('dateTime="2026-12-02T10:00:00Z"')
    expect(childButtons[1]).toContain('Remember the focus target')
    expect(childButtons[1]).toContain('#29')
    expect(childButtons[1]).toContain('class="sr-only">open</span>')
    expect(childButtons[1]).not.toContain('Private repository')
    expect(childButtons[1]).not.toContain('<time')
    expect(markup.slice(0, description)).not.toContain('Update cross-repository navigation')
    expect(markup.slice(0, description)).not.toContain('Remember the focus target')

    const mentioning = markup.slice(markup.lastIndexOf('<button', mentions), comments)
    expect(mentioning).toMatch(/aria-expanded="true"[^>]*aria-controls="([^"]+)".*?<ul[^>]*id="\1"/s)
    expect(mentioning.split('</button>')[0]).toContain('>2</span>')
    expect(mentioning).not.toContain('role="switch"')
    expect(mentioning).toContain('Refine focus restoration across long filtered workspace search results')
    expect(mentioning).toContain('#93')
    expect(mentioning).not.toContain('northstar/ui')
    expect(mentioning).toContain('Improve focus announcements')
    expect(mentioning.indexOf('Refine focus restoration across long filtered workspace search results')).toBeLessThan(mentioning.indexOf('Improve focus announcements'))
    expect(mentioning).toContain('class="sr-only">draft</span>')
    expect(mentioning).toContain('dateTime="2026-12-03T14:00:00Z"')
    const mentionRows = mentioning.slice(mentioning.indexOf('<ul'))
    const firstMention = mentionRows.match(/<button[^>]*>.*?<\/button>/s)?.[0] ?? ''
    expect(firstMention).toMatch(/data-detail-link-text=""[^>]*>Refine focus restoration across long filtered workspace search results<\/span>/)
    expect(firstMention).toMatch(/class="[^"]*\btruncate\b[^"]*">Refine focus restoration across long filtered workspace search results<\/span>/)
    expect(firstMention).toMatch(/Refine focus restoration across long filtered workspace search results.*?#93.*?Private repository.*?<time/s)
    expect(markup.indexOf('First reply')).toBeLessThan(markup.indexOf('Second reply'))
  })

  it('shows independent PR counts and actions only for linked sub-issues', () => {
    const links = issueRelationships.linkedPullRequests ?? []
    const child = issueRelationships.relatedIssues![0]
    const markup = renderDetail([], issue, undefined, false, {
      ...issueRelationships,
      linkedPullRequests: [],
      relatedIssues: [
        {
          totalCount: 1,
          links
        },
        {
          totalCount: 2,
          links: [...links, {
            ...links[0],
            number: 55
          }]
        },
        {
          totalCount: 0,
          links: []
        },
        {
          totalCount: 101,
          links
        }
      ].map((pullRequests, index) => ({
        ...child,
        number: 31 + index,
        url: `https://github.com/northstar/ui/issues/${31 + index}`,
        pullRequests
      })),
      unavailable: ['relatedIssues']
    })

    const rows = markup.slice(markup.indexOf('>Sub-issues<'), markup.indexOf('>Mentioned in<')).split('</li>')
    expect(rows[0]).toMatch(/#31.*?<time.*?<\/button>.*?<button[^>]*aria-label="Open linked pull request northstar\/desktop#54".*?>1<\/span>/s)
    expect(rows[1]).toContain('aria-label="Show 2 linked pull requests"')
    expect(rows[1]).toContain('aria-haspopup="menu"')
    expect(rows[1]).toContain('>2</span>')
    expect(rows[2]).not.toContain('linked pull request')
    expect(rows[3]).toContain('101 linked pull requests')
    expect(rows[3]).not.toContain('Open linked pull request')
    expect(markup.slice(markup.indexOf('>Mentioned in<'))).not.toContain('linked pull request')
  })

  it.each([false, true])('shows the single cached linked PR byline action (refreshing: %s)', refreshing => {
    const markup = renderDetail([], issue, undefined, false, issueRelationships, refreshing)
    const byline = issueByline(markup)
    expect(byline).toContain('aria-label="Open linked pull request #54"')
    expect(byline).toContain('text-emerald-400')
    expect(byline).toContain('<span aria-hidden="true">#54</span>')
    expect(byline.includes('aria-busy="true"')).toBe(refreshing)
    expect(byline.includes('data-loading=""')).toBe(refreshing)
    expect(markup).not.toContain('Linked PRs')
    expect(markup.match(/Open linked pull request #54/g)).toHaveLength(1)
  })

  it('shows a menu and count in the byline for multiple linked pull requests', () => {
    const markup = renderDetail([], issue, undefined, false, {
      ...issueRelationships,
      linkedPullRequests: [...(issueRelationships.linkedPullRequests ?? []), {
        number: 55,
        title: 'Handle linked items',
        state: 'OPEN',
        draft: false,
        url: 'https://github.com/northstar/desktop/pull/55',
        repository: 'northstar/desktop'
      }]
    })

    const byline = issueByline(markup)
    expect(byline).toContain('aria-label="Show 2 linked pull requests"')
    expect(byline).toContain('aria-haspopup="menu"')
    expect(byline).toContain('>2</span>')
    expect(markup).not.toContain('Linked PRs')
  })

  it('omits the byline PR action when no pull requests are linked', () => {
    const markup = renderDetail([], issue, undefined, false, {
      ...issueRelationships,
      linkedPullRequests: []
    })

    expect(markup).toContain('opened on <time')
    expect(markup).not.toContain('Open linked pull request')
    expect(markup).not.toContain('linked pull requests')
    expect(markup).not.toContain('Linked PRs')
  })

  it('shows an icon-only status while the uncached linked PRs are loading', () => {
    const markup = renderDetail([], issue, undefined, false, undefined, true)
    const byline = issueByline(markup)

    expect(byline).toContain('role="status"')
    expect(byline).toContain('data-loading=""')
    expect(byline).toContain('class="sr-only">Loading linked pull requests</span>')
    expect(byline).not.toContain('Open linked pull request')
    expect(markup).not.toContain('Refreshing issue details')
    expect(markup).not.toContain('Checking…')
  })

  it('still shows a sub-issue-only list before comments when the description is empty', () => {
    const markup = renderDetail([firstComment], {
      ...issue,
      body: null
    }, undefined, false, {
      ...issueRelationships,
      relatedIssues: issueRelationships.relatedIssues?.filter(relation => relation.kind === 'subIssue') ?? []
    })

    expect(markup).not.toContain('aria-label="Description"')
    expect(markup).not.toContain('No other relationships')
    expect(markup).not.toContain('No relationships')
    expect(markup).not.toContain('aria-label="Issues this issue blocks"')
    expect(markup).toContain('>Sub-issues<')
    expect(markup.indexOf('Update cross-repository navigation')).toBeLessThan(markup.indexOf('aria-label="Issue comments"'))
  })

  it('preserves cached children when relationship refresh fails', () => {
    const markup = renderDetail([], issue, undefined, false, {
      ...issueRelationships,
      unavailable: ['relatedIssues']
    })

    expect(markup).toContain('>Sub-issues<')
    expect(markup).toContain('Update cross-repository navigation')
    expect(markup).toContain('Publish accessibility helpers')
  })

  it('omits empty sub-issue sections even when there are other relationships', () => {
    const markup = renderDetail([firstComment], issue, undefined, false, {
      ...issueRelationships,
      relatedIssues: issueRelationships.relatedIssues?.filter(relation => relation.kind !== 'subIssue') ?? []
    })

    expect(markup).toContain('Keyboard accessibility')
    expect(markup).not.toContain('>Sub-issues<')
    expect(markup).toContain('aria-label="Issue comments"')
  })

  it.each(['pull', 'release', 'alert'] as const)('does not render issue metadata or children for a %s', kind => {
    const markup = renderDetail([], {
      ...issue,
      kind
    }, undefined, false, issueRelationships)

    expect(markup).not.toContain('>Sub-issues<')
    expect(markup).not.toContain('>Mentioned in<')
    expect(markup).not.toContain('Keyboard accessibility')
    expect(markup).not.toContain('Fix focus restoration')
    expect(markup).not.toContain('Open linked pull request #54')
    expect(markup).not.toContain('aria-label="Issue details"')
  })
})

describe('ItemDetail discussion', () => {
  it('places read-only reaction badges below the matching pull request comments and replies', () => {
    const conversation: IssueComment = {
      ...firstComment,
      reactions: [{
        kind: 'thumbsUp',
        count: 1
      }, {
        kind: 'eyes',
        count: 0
      }]
    }

    const reply: PullReviewEntry = {
      id: 'review-comment:50',
      kind: 'lineComment',
      author: 'reviewer',
      authorAvatarUrl: null,
      body: 'Inline reply',
      url: 'https://github.com/northstar/desktop/pull/42#discussion_r50',
      createdAt: '2026-12-03T11:00:00Z',
      updatedAt: null,
      state: null,
      path: 'src/focus.ts',
      line: 42,
      replyToId: 'review-comment:49',
      reviewId: null,
      reactions: [{
        kind: 'heart',
        count: 2
      }]
    }

    const pull = {
      ...issue,
      kind: 'pull' as const
    }

    const markup = renderDetail([conversation, secondComment], pull, [reply])
    const cards = markup.match(/<article\b[^>]*>.*?<\/article>/gs) ?? []
    expect(cards).toHaveLength(3)
    expect(cards[0]).toMatch(/First reply.*?aria-label="Reactions".*?>👍<\/span>.*?<\/span>1<\/li>/s)
    expect(cards[0]).not.toContain('👀')
    expect(cards[0]).not.toContain('❤️')
    expect(cards[1]).toContain('Second reply')
    expect(cards[1]).not.toContain('aria-label="Reactions"')
    expect(cards[2]).toMatch(/Inline reply.*?aria-label="Reactions".*?>❤️<\/span>.*?<\/span>2<\/li>/s)
    expect(cards[0]).not.toMatch(/aria-label="Reactions".*?<button/s)
    expect(renderDetail([conversation])).not.toContain('aria-label="Reactions"')

    const collapsed = renderDetail([], pull, [reply], false, undefined, false, [{
      id: reply.id,
      isResolved: true,
      minimizedReason: null
    }])

    expect(collapsed).toContain('Resolved')
    expect(collapsed).not.toContain('aria-label="Reactions"')
  })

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

  it.each([
    ['SPAM', 'Spam'],
    ['OFF_TOPIC', 'Off-topic'],
    ['low-quality', 'Low quality'],
    ['DUPLICATE', 'Duplicate'],
    ['NEW_REASON', 'Hidden']
  ])('collapses a minimized %s issue comment without hiding ordinary replies', (reason, label) => {
    const markup = renderDetail([secondComment, firstComment], issue, undefined, false, undefined, false, [{
      id: 'comment:1',
      isCollapsed: true,
      minimizedReason: reason
    }])

    const summary = markup.match(/<details[^>]*><summary[^>]*>.*?<\/summary>/s)?.[0] ?? ''
    expect(summary).toContain(label)
    expect(summary).toContain('mona')
    expect(summary).toContain('dateTime="2026-12-02T10:00:00Z"')
    expect(summary).not.toMatch(/<details[^>]*\bopen=/)
    expect(markup).not.toContain('First reply')
    expect(markup).toContain('<code>Second reply</code>')
    expect(markup).toContain('2 comments')
    expect(markup.indexOf(label)).toBeLessThan(markup.indexOf('Second reply'))
  })

  it('keeps cached comments visible if a marker no longer requires collapse', () => {
    const markup = renderDetail([firstComment], issue, undefined, false, undefined, false, [{
      id: 'comment:1',
      isCollapsed: false,
      minimizedReason: null
    }])

    expect(markup).toContain('<em>First reply</em>')
    expect(markup).not.toContain('<details')
  })

  it('starts each resolved or outdated review entry collapsed without grouping or hiding active decisions', () => {
    const line: PullReviewEntry = {
      id: 'review-comment:50',
      kind: 'lineComment',
      author: 'resolved-author',
      authorAvatarUrl: null,
      body: 'Resolved first body',
      url: 'https://github.com/northstar/desktop/pull/42#discussion_r50',
      createdAt: '2026-12-02T10:30:00Z',
      updatedAt: null,
      state: null,
      path: 'src/focus.ts',
      line: 42,
      replyToId: null,
      reviewId: null
    }

    const reviews: PullReviewEntry[] = [{
      ...line,
      id: 'review-comment:51',
      author: 'resolved-reply-author',
      body: 'Resolved reply body',
      createdAt: '2026-12-02T11:30:00Z',
      replyToId: line.id
    }, {
      ...line,
      id: 'review-comment:52',
      author: 'active-author',
      body: 'Active line comment',
      createdAt: '2026-12-02T11:00:00Z'
    }, {
      ...line,
      id: 'review-comment:53',
      author: 'outdated-author',
      body: 'Outdated line body',
      createdAt: '2026-12-02T12:00:00Z'
    }, {
      ...line,
      id: 'review:54',
      kind: 'review',
      author: 'dismissed-author',
      body: 'Dismissed review body',
      state: 'DISMISSED',
      createdAt: '2026-12-02T12:30:00Z'
    }, {
      ...line,
      id: 'review:55',
      kind: 'review',
      author: 'approved-author',
      body: 'Active review body',
      state: 'APPROVED',
      createdAt: '2026-12-02T13:00:00Z'
    }, {
      ...line,
      id: 'review:56',
      kind: 'review',
      author: 'changes-author',
      body: 'Active change request',
      state: 'CHANGES_REQUESTED',
      createdAt: '2026-12-02T13:30:00Z'
    }, line]

    const markers: DiscussionMarker[] = [{
      id: line.id,
      isResolved: true,
      minimizedReason: null
    }, {
      id: 'review-comment:51',
      isResolved: true,
      minimizedReason: null
    }, {
      id: 'review-comment:53',
      isOutdated: true,
      minimizedReason: null
    }]

    const markup = renderDetail([firstComment], {
      ...issue,
      kind: 'pull'
    }, reviews, false, undefined, false, markers)

    const summaries = Array.from(markup.matchAll(/<details[^>]*><summary[^>]*>.*?<\/summary>/gs), match => match[0])
    expect(summaries).toHaveLength(4)
    expect(summaries[0]).toContain('resolved-author')
    expect(summaries[0]).toContain('Resolved')
    expect(summaries[1]).toContain('resolved-reply-author')
    expect(summaries[1]).toContain('Resolved')
    expect(summaries[2]).toContain('outdated-author')
    expect(summaries[2]).toContain('Outdated')
    expect(summaries[3]).toContain('dismissed-author')
    expect(summaries[3]).toContain('Dismissed')
    expect(markup).toContain('8 entries')
    for (const body of ['Resolved first body', 'Resolved reply body', 'Outdated line body', 'Dismissed review body']) {
      expect(markup).not.toContain(body)
    }

    const ordered = [
      'First reply', 'resolved-author', 'Active line comment', 'resolved-reply-author',
      'outdated-author', 'dismissed-author', 'Active review body', 'Active change request'
    ]

    for (let index = 1; index < ordered.length; index += 1) {
      expect(markup.indexOf(ordered[index - 1])).toBeLessThan(markup.indexOf(ordered[index]))
    }

    expect(markup).toContain('>Approved<')
    expect(markup).toContain('>Changes requested<')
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

  it('does not announce a zero count while uncached pull request discussion is loading', () => {
    const markup = renderToStaticMarkup(createElement(ItemDetail, {
      item: {
        ...issue,
        kind: 'pull'
      },
      comments: [],
      commentsLoading: true,
      canComment: false,
      onPostComment: async () => {},
      onOpenGitHub: async () => {},
      onClose: () => {}
    }))

    expect(markup).toContain('Refreshing discussion…')
    expect(markup).not.toContain('0 entries')
    expect(markup).not.toContain('No discussion yet.')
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

  it('keeps navigation available on a linked pull request that has not been cached', () => {
    const markup = renderDetail([], {
      ...issue,
      kind: 'pull',
      body: null
    }, undefined, true)

    expect(markup).toContain('Pull request details are unavailable in the local cache.')
    expect(markup).toContain('aria-label="Open in GitHub"')
    expect(markup).not.toContain('<time')
    expect(markup).not.toContain('No discussion yet.')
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
    expect(markup).toContain('<span role="status" class="sr-only"></span>')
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

describe('ItemDetail pull request branches', () => {
  it('shows the source, copy action, and target next to the repository name above the title', () => {
    const markup = renderToStaticMarkup(createElement(ItemDetail, {
      item: {
        ...issue,
        kind: 'pull'
      },
      comments: [],
      pullDevelopment: {
        branches: {
          head: 'fix/retain-notes',
          base: 'release/2'
        },
        issues: [],
        linksStale: false
      },
      canComment: false,
      onPostComment: async () => {},
      onOpenGitHub: async () => {},
      onClose: () => {}
    }))

    const byline = markup.slice(markup.indexOf('>northstar/desktop</span>'), markup.indexOf('<h2'))
    expect(byline).toMatch(/aria-label="Pull request branches".*title="fix\/retain-notes".*aria-label="Copy source branch".*title="release\/2"/s)
  })

  it('shows the repository name by itself when the branch names are unavailable', () => {
    const markup = renderDetail([], {
      ...issue,
      kind: 'pull'
    })

    expect(markup).toContain('>northstar/desktop</span>')
    expect(markup).not.toContain('Copy source branch')
  })
})

describe('ItemDetail description reactions', () => {
  function renderWithReactions(kind: FeedItem['kind'], body: string | null, linkedItemPending = false) {
    return renderToStaticMarkup(createElement(ItemDetail, {
      item: {
        ...issue,
        kind,
        body
      },
      linkedItemPending,
      comments: [],
      issueDetails: {
        ...issueRelationships,
        reactions: [{
          kind: 'thumbsUp',
          count: 1
        }]
      },
      pullDevelopment: {
        branches: null,
        issues: null,
        linksStale: false,
        reactions: [{
          kind: 'rocket',
          count: 2
        }]
      },
      canComment: false,
      onPostComment: async () => {},
      onOpenGitHub: async () => {},
      onClose: () => {}
    }))
  }

  it.each([
    ['issue', '👍', 1],
    ['pull', '🚀', 2]
  ] as const)('shows %s reactions after the description and when the body is empty', (kind, emoji, count) => {
    const withBody = renderWithReactions(kind, 'Opening description')
    const withoutBody = renderWithReactions(kind, null)
    expect(withBody).toMatch(/aria-label="Description".*?Opening description.*?<\/section><ul[^>]*aria-label="Reactions"/s)
    expect(withoutBody).not.toContain('aria-label="Description"')

    for (const markup of [withBody, withoutBody]) {
      const reactions = markup.match(/<ul[^>]*aria-label="Reactions"[^>]*>.*?<\/ul>/s)?.[0] ?? ''
      expect(reactions).toContain(`>${emoji}</span>`)
      expect(reactions).toContain(`</span>${count}</li>`)
      expect(reactions.match(/<li\b/g)).toHaveLength(1)
    }
  })

  it('omits description reactions from releases and uncached linked pull requests', () => {
    expect(renderWithReactions('release', 'Release notes')).not.toContain('aria-label="Reactions"')
    expect(renderWithReactions('pull', null, true)).not.toContain('aria-label="Reactions"')
  })
})

describe('ItemDetail accessibility with two visible panes', () => {
  it('keeps all section labels and composer IDs unique', () => {
    const props = {
      item: issue,
      comments: [firstComment],
      issueDetails: issueRelationships,
      canComment: true,
      onPostComment: async () => {},
      onOpenGitHub: async () => {},
      onClose: () => {}
    }

    const markup = renderToStaticMarkup(createElement(
      'div',
      null,
      createElement(ItemDetail, {
        ...props,
        detailTitleId: 'drawer-issue-title'
      }),
      createElement(ItemDetail, props)
    ))

    const ids = Array.from(markup.matchAll(/\sid="([^"]+)"/g), match => match[1])
    expect(new Set(ids).size).toBe(ids.length)
    expect(markup).toContain('aria-labelledby="drawer-issue-title"')
    for (const match of markup.matchAll(/\s(?:aria-labelledby|for)="([^"]+)"/g)) {
      expect(ids).toContain(match[1])
    }
  })
})
