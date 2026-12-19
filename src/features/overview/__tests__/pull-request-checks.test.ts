import { type ComponentProps, createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { PullRequestChecks } from '../pull-request-checks'

function renderChecks(props: ComponentProps<typeof PullRequestChecks>) {
  return renderToStaticMarkup(createElement(PullRequestChecks, props))
}

describe('pull request check badge', () => {
  it('renders an accessible, noninteractive placeholder for a pending fetch', () => {
    const markup = renderChecks({ loading: true })
    expect(markup).toContain('data-slot="pull-request-checks-skeleton"')
    expect(markup).toContain('Loading CI checks')
    expect(markup).not.toContain('data-base-ui-tooltip-trigger')
  })

  it('retains the available job ratio while a refresh is pending', () => {
    const markup = renderChecks({
      loading: true,
      checks: {
        status: 'ready',
        headSha: 'head',
        checkedAt: null,
        updatedAt: '2026-12-18T12:00:00Z',
        jobs: [{
          name: 'Build',
          workflow: null,
          state: 'IN_PROGRESS'
        }]
      }
    })

    expect(markup).toContain('0/1')
    expect(markup).not.toContain('pull-request-checks-skeleton')
  })

  it('does not render a placeholder when no fetch is pending', () => {
    expect(renderChecks({})).toBe('')
  })
})
