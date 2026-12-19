import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

import { formatRateLimitReset, RateLimitIndicator } from '../rate-limit-indicator'
import { useRateLimits } from '../use-rate-limits'

vi.mock('../use-rate-limits', () => ({ useRateLimits: vi.fn() }))

const now = new Date(2026, 11, 18, 12).getTime()
const reset = now / 1000 + 1_800

const state = {
  limits: {
    rest: {
      limit: 5000,
      remaining: 2000,
      reset
    },
    graphql: {
      limit: 5000,
      remaining: 4000,
      reset
    }
  },
  loading: false,
  unavailable: false,
  online: true,
  now,
  refresh: vi.fn()
}

function renderIndicator(overrides: Partial<ReturnType<typeof useRateLimits>> = {}) {
  vi.mocked(useRateLimits).mockReturnValue({
    ...state,
    ...overrides
  })

  return renderToStaticMarkup(createElement(RateLimitIndicator))
}

describe('GitHub API rate limits', () => {
  it('uses the lower remaining percentage and labels the tooltip trigger', () => {
    const markup = renderIndicator()
    expect(markup).toContain('aria-label="GitHub API rate limits"')
    expect(markup).toContain('40%')
  })

  it('withholds the current percentage for an offline, expired, failed, or unknown result', () => {
    expect(renderIndicator({ online: false })).not.toContain('40%')
    expect(renderIndicator({ now: reset * 1000 })).not.toContain('40%')
    expect(renderIndicator({ unavailable: true })).not.toContain('40%')
    expect(renderIndicator({ limits: null })).not.toContain('0%')
  })

  it('adds the local calendar date when a limit resets on another day', () => {
    const nextDay = new Date(2026, 11, 19, 12, 30)
    const date = new Intl.DateTimeFormat(undefined, { day: 'numeric' }).format(nextDay)
    expect(formatRateLimitReset(nextDay.getTime() / 1000, now)).toContain(date)
    expect(formatRateLimitReset(reset, now)).not.toContain(date)
  })
})
