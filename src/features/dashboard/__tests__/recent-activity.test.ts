import { type ComponentProps, createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

import type { FeedItem } from '@/features/overview/feed-items'

import { RecentActivity } from '../recent-activity'

function item(number: number, repo = 'Northstar/Desktop'): FeedItem {
  return {
    id: `test-${number}`,
    title: `Activity item ${number}`,
    kind: 'issue',
    number,
    repo,
    updatedAt: '2026-12-01T10:00:00Z',
    createdAt: '2026-12-01T09:00:00Z',
    state: 'open',
    author: null,
    body: null,
    labels: [],
    severity: null,
    tag: null,
    url: ''
  }
}

function markup(props: Omit<ComponentProps<typeof RecentActivity>, 'onSelect'>) {
  return renderToStaticMarkup(createElement(RecentActivity, {
    onSelect: () => {},
    now: new Date('2026-12-01T10:30:00Z'),
    ...props
  }))
}

describe('RecentActivity', () => {
  it('scopes case-insensitively before taking six items in the supplied order', () => {
    const readLaterRepository = vi.fn(() => 'Northstar/Desktop')
    const html = markup({
      items: [
        item(0, 'Northstar/Tooling'),
        ...[5, 4, 3, 2, 1, 6].map(number => item(number)),
        {
          ...item(7),
          get repo() {
            return readLaterRepository()
          }
        }
      ],
      repository: 'northstar/desktop',
      onClearScope: () => {},
      selectedItemId: 'test-5'
    })

    expect(html).toContain('Clear scope')
    expect(html).toContain('6 shown')
    expect(html).toContain('aria-current="true"')
    expect(html.indexOf('Activity item 5')).toBeLessThan(html.indexOf('Activity item 4'))
    expect(html).toContain('Activity item 6')
    expect(html).not.toContain('Activity item 0')
    expect(html).not.toContain('Activity item 7')
    expect(readLaterRepository).not.toHaveBeenCalled()
  })

  it('uses a distinct observer marker and summarizes cached CI results', () => {
    const pull: FeedItem = {
      ...item(1),
      kind: 'pull',
      checks: {
        status: 'unavailable',
        headSha: null,
        checkedAt: null,
        updatedAt: '2026-12-01T10:15:00Z',
        jobs: [{
          name: 'lint',
          workflow: null,
          state: 'SUCCESS'
        }, {
          name: 'build',
          workflow: null,
          state: 'FAILURE'
        }]
      }
    }

    const html = markup({ items: [pull] })

    expect(html).toContain('data-pull-id="test-1"')
    expect(html).not.toContain('data-item-id')
    expect(html).toContain('data-tone="stale"')
    expect(html).toContain('Last known checks: 1 of 2 passed')
  })
})
