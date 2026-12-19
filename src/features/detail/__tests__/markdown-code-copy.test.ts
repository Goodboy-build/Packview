import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { Markdown } from '../markdown'

const render = (lines: string[]) => renderToStaticMarkup(createElement(Markdown, { text: lines.join('\n') }))

describe('Markdown code block copying', () => {
  it('provides a copy button for fenced and indented code blocks, independently of language', () => {
    const html = render([
      'Inline `pnpm test` has no copy button.',
      '',
      '```sh',
      'pnpm test',
      '```',
      '',
      '```',
      'plain fence',
      '```',
      '',
      '    indented code'
    ])

    expect(html.match(/aria-label="Copy code"/g)).toHaveLength(3)
    const blocks = Array.from(html.matchAll(/<pre[^>]*>(.*?)<\/pre>/gs), match => match[1])
    expect(blocks).toEqual([
      '<code class="language-sh">pnpm test\n</code>',
      '<code>plain fence\n</code>',
      '<code>indented code\n</code>'
    ])

    expect(html).toContain('<code>pnpm test</code> has no copy button.')
    expect(html).not.toMatch(/<pre[^>]*>(?:(?!<\/pre>)[\s\S])*<button/)
  })

  it('offers copy inside a collapsed disclosure and leaves XML content in the code block', () => {
    const html = render([
      '<details><summary>Prompt for AI agents (unresolved issues)</summary>',
      '',
      '```xml',
      '<issues>',
      '  <issue id="123">Fix & verify.</issue>',
      '</issues>',
      '```',
      '',
      '</details>'
    ])

    const disclosure = html.match(/<details[^>]*>(.*?)<\/details>/s)?.[1]
    expect(disclosure).toContain('aria-label="Copy code"')
    expect(disclosure).toContain('<code class="language-xml">&lt;issues&gt;\n  &lt;issue id=&quot;123&quot;&gt;Fix &amp; verify.&lt;/issue&gt;\n&lt;/issues&gt;\n</code>')
  })
})
