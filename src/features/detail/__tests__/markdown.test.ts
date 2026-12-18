import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { Markdown } from '../markdown'

function render(text: string) {
  return renderToStaticMarkup(createElement(Markdown, { text }))
}

describe('Markdown', () => {
  it('renders GitHub Flavored Markdown', () => {
    const html = render([
      '## Review',
      '',
      '> Use `pnpm test` with ~~legacy~~ plans.',
      '',
      '- [x] Passed',
      '- [ ] Pending',
      '',
      '| Name | Value |',
      '| --- | --- |',
      '| First | 1 |',
      '',
      '```ts',
      'const count = 1',
      '```'
    ].join('\n'))

    expect(html).toContain('<h2>Review</h2>')
    expect(html).toContain('<blockquote>')
    expect(html).toContain('<code>pnpm test</code>')
    expect(html).toContain('<del>legacy</del>')
    expect(html).toContain('type="checkbox"')
    expect(html).toContain('disabled=""')
    expect(html).toContain('checked=""')
    expect(html).toContain('<table>')
    expect(html).toContain('<pre><code class="language-ts">const count = 1')
  })

  it('renders only the label for named HTTPS links and keeps the full destination on hover', () => {
    const replay = 'https://analytics.example.test/project/123/replay/01932100-12ab-4cde-8f12-0123456789ab'
    const query = [
      'start=2026-01-02T03%3A04%3A05Z',
      'filter=%7B%22session%22%3A%22mobile%20checkout%22%7D',
      'autoplay=false'
    ]

    const fragment = '#event%2F123'
    const destination = `${replay}?${query.join('&')}${fragment}`
    const html = render(`[View in PostHog](${destination})`)

    expect(html).toContain(`title="${replay}?${query.join('&amp;')}${fragment}">View in PostHog</button>`)
    expect(html).not.toContain('href=')
    expect(html).not.toContain('(https://')
  })

  it('renders bare autolinks once and supports HTTPS ports', () => {
    const bare = 'https://github.com/org/repo/issues/1'
    const html = render(`${bare}\n\n[Docs](https://docs.example.test:8443/guide)`)

    expect(html.match(/<button\b/g)).toHaveLength(2)
    expect(html).toContain(`title="${bare}">${bare}</button>`)
    expect(html).toContain('title="https://docs.example.test:8443/guide">Docs</button>')
  })

  it('leaves unapproved destinations inert', () => {
    const html = render([
      '[credentials](https://user:pass@example.test/)',
      '[userinfo marker](https://@example.test/)',
      '[insecure](http://example.test/)',
      '[relative](//example.test/)',
      '[local](./notes.md)',
      '[file](file:///tmp/secret.txt)',
      '[email](mailto:octocat@example.test)',
      '[missing authority](https:///example.test/)',
      '[invalid port](https://example.test:99999/)'
    ].join('\n\n'))

    expect(html).toContain('<span>credentials</span>')
    expect(html).toContain('<span>insecure</span>')
    expect(html).not.toMatch(/<button|href=|example\.test|notes\.md|secret\.txt/)
  })

  it('drops raw HTML, active URL schemes and remote media', () => {
    const html = render([
      '<script src="https://example.com/evil.js"></script>',
      '<iframe src="https://example.com/frame"></iframe>',
      '<img src="https://example.com/track" onerror="alert(1)">',
      '',
      '![Image description](https://example.com/photo)',
      '',
      '[Script](java&#x73;cript:alert(1))',
      '[Document](data:text/html;base64,PHNjcmlwdD4=)'
    ].join('\n'))

    expect(html).toContain('Image description')
    expect(html).toContain('Script')
    expect(html).toContain('Document')
    expect(html).not.toMatch(/<img|<script|<iframe|onerror|example\.com|javascript:|data:text|href=|src=/i)
  })
})
