import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { Markdown } from '../markdown'

function render(lines: string[]) {
  return renderToStaticMarkup(createElement(Markdown, {
    text: lines.join('\n'),
    fullName: 'acme/demo'
  }))
}

describe('GitHub Markdown disclosures', () => {
  it('renders the linked commit hashes and compare view in a Dependabot disclosure', () => {
    const repository = 'https://github.com/follow-redirects/follow-redirects'
    const commits = [
      ['0130c9ab9296132408319cf53b5e6bd47c055510', 'Release version 1.16.3 of the npm package.'],
      ['5f624225f7b1b3e1e6c502be7a38cd61f838cab0', 'Escape braces.'],
      ['e3b45a7a104fd84ab8e8914c78e9df4b930c1651', 'Release version 1.16.2 of the npm package.'],
      ['b0a7751e9cd64cd8eeb6ec67d2f206a9cc88d3f8', 'Use Array.isArray.'],
      ['d96d1fe6781172705baf6ae2d3d56a2a99a52397', 'Add funding emergency notice.']
    ]

    const compare = `${repository}/compare/v1.16.1...v1.16.3`
    const html = render([
      `Bumps [follow-redirects](${repository}) from 1.16.1 to 1.16.3.`,
      '<details>',
      '<summary>Commits</summary>',
      '<ul>',
      ...commits.map(([hash, message]) => `<li><a href="${repository}/commit/${hash}"><code>${hash.slice(0, 7)}</code></a> ${message}</li>`),
      `<li>See full diff in <a href="${compare}">compare view</a></li>`,
      '</ul>',
      '</details>',
      '<br />',
      '',
      '',
      '> **Note**',
      '> Automatic rebases have been disabled on this pull request as it has been open for over 30 days.'
    ])

    const list = html.match(/<details>\s*<summary>Commits<\/summary>\s*<ul>(.*?)<\/ul>\s*<\/details>/s)?.[1]
    expect(list?.match(/<li>/g)).toHaveLength(6)
    for (const [hash, message] of commits) {
      expect(list).toContain(`<li><button type="button" class="pack-markdown-link" title="${repository}/commit/${hash}"><code>${hash.slice(0, 7)}</code></button> ${message}</li>`)
    }

    expect(list).toContain(`title="${compare}">compare view</button></li>`)
    expect(html).toContain('<strong>Note</strong>')
  })

  it('decodes list text and destinations while leaving unsafe links inactive', () => {
    const unsafeLinks = [
      ['java&#x73;cript:attack()', 'Script'],
      ['http://unsafe.example/', 'HTTP'],
      ['https://user&commat;unsafe.example/', 'Credentials'],
      ['https://unsafe.example/path&bsol;tail', 'Backslash'],
      ['https://unsafe.example/path&#9;tail', 'Control character']
    ]

    const html = render([
      '<details><summary>Commits</summary>',
      '<ul>',
      '<li><a href=\'https://docs.example.test/compare?first=a&amp;second=b\'>Compare &amp; verify <code>&lt;ref&gt;</code></a></li>',
      ...unsafeLinks.map(([url, label]) => `<li><a href="${url}">${label}</a></li>`),
      '</ul>',
      '</details>'
    ])

    expect(html).toContain('title="https://docs.example.test/compare?first=a&amp;second=b">Compare &amp; verify <code>&lt;ref&gt;</code></button>')
    for (const [, label] of unsafeLinks) {
      expect(html).toContain(`<li><span>${label}</span></li>`)
    }

    expect(html).not.toMatch(/unsafe\.example|attack\(\)|href=/)
  })

  it('skips unsupported HTML lists and preserves literal code and normal Markdown', () => {
    const list = '<ul><li><a href="https://docs.example.test/guide">Example</a></li></ul>'
    const html = render([
      list,
      '',
      '<details><summary>Examples</summary>',
      '',
      `Literal \`${list}\`.`,
      '',
      '```html',
      list,
      '```',
      '',
      `    ${list}`,
      '',
      '<ul><li><a href="https://docs.example.test/guide" onclick="attack()">Extra attribute</a></li></ul>',
      '',
      '<ul><li><iframe src="https://docs.example.test/frame"></iframe></li></ul>',
      '',
      `<script>${list}</script>`,
      '',
      '- Ordinary Markdown remains',
      '',
      '</details>'
    ])

    expect(html.match(/<ul>/g)).toHaveLength(1)
    expect(html.match(/&lt;ul&gt;/g)).toHaveLength(3)
    expect(html).toContain('<li>Ordinary Markdown remains</li>')
    expect(html).not.toMatch(/pack-markdown-link|<iframe|<script|onclick|attack\(\)|Extra attribute/)
  })

  it('renders the CodeQL comment as a collapsed native disclosure and preserves fenced XML', () => {
    const html = render([
      '**23 issues found**',
      '',
      '<details><summary>Prompt for AI agents (unresolved issues)</summary>',
      '',
      '```xml',
      '<issues>',
      '  <issue path="src/example.ts">Review #123</issue>',
      '</issues>',
      '```',
      '',
      '</details>',
      '',
      '- Ordinary Markdown remains'
    ])

    expect(html).toContain('<strong>23 issues found</strong>')
    expect(html).toMatch(/<details(?: class="[^"]*")?>\s*<summary[^>]*>Prompt for AI agents \(unresolved issues\)<\/summary>/)
    expect(html).toContain('class="language-xml"')
    expect(html).toContain('&lt;issues&gt;')
    expect(html).toContain('&lt;issue path=&quot;src/example.ts&quot;&gt;Review #123&lt;/issue&gt;')
    expect(html).not.toContain('title="https://github.com/acme/demo/issues/123"')
    expect(html).toContain('<li>Ordinary Markdown remains</li>')
  })

  it('preserves independent siblings and nested disclosures with formatted summaries', () => {
    const html = render([
      '<details open>',
      '<summary>Outer **findings** and `checks`</summary>',
      '',
      'See #42 and [the docs][guide].',
      '',
      '<details><summary>Nested findings</summary>',
      '',
      'Nested content.',
      '',
      '<ul><li><a href="https://docs.example.test/nested">Nested details</a></li></ul>',
      '',
      '</details>',
      '',
      'Outer content after nested findings.',
      '',
      '</details>',
      '',
      '<details>',
      '<summary>Sibling findings</summary>',
      '',
      'Sibling content.',
      '',
      '</details>',
      '',
      '[guide]: https://docs.example.test/guide'
    ])

    expect(html.match(/<details\b/g)).toHaveLength(3)
    expect(html.match(/\bopen=""/g)).toHaveLength(1)
    expect(html).toMatch(/<details[^>]*\bopen=""[^>]*>\s*<summary[^>]*>Outer <strong>findings<\/strong> and <code>checks<\/code><\/summary>/)
    expect(html).toMatch(/Nested content\.[\s\S]*?<\/details>[\s\S]*?Outer content after nested findings\.[\s\S]*?<\/details>\s*<details[^>]*>\s*<summary[^>]*>Sibling findings/)
    expect(html).toContain('title="https://docs.example.test/nested">Nested details</button>')
    expect(html).toContain('title="https://github.com/acme/demo/issues/42">#42</button>')
    expect(html).toContain('title="https://docs.example.test/guide">the docs</button>')
  })

  it('keeps links in the summary as readable text without a competing control', () => {
    const html = render([
      '<details><summary>[Review the notes](https://docs.example.test/notes) for #42</summary>',
      '',
      '[Read the body link](https://docs.example.test/body)',
      '',
      '</details>'
    ])

    const summary = html.match(/<summary[^>]*>(.*?)<\/summary>/s)?.[1]
    expect(summary).toContain('Review the notes')
    expect(summary).toContain('#42')
    expect(summary).not.toMatch(/<button|<a[ >]|href=/)
    expect(html).toContain('title="https://docs.example.test/body">Read the body link</button>')
  })

  it('keeps disclosure-shaped text in inline, fenced and indented code', () => {
    const html = render([
      'Literal `<details><summary>Inline</summary></details>`.',
      '',
      '```html',
      '<details><summary>Fenced</summary>',
      '</details>',
      '```',
      '',
      '    <details><summary>Indented</summary>',
      '    </details>'
    ])

    expect(html).not.toMatch(/<details|<summary/)
    for (const label of ['Inline', 'Fenced', 'Indented']) {
      expect(html).toContain(`&lt;details&gt;&lt;summary&gt;${label}&lt;/summary&gt;`)
    }
  })

  it('does not render untrusted disclosure attributes, raw media, or unsafe links', () => {
    const html = render([
      '<details open id="untrusted-details" class="untrusted-style" ontoggle="attack()">',
      '<summary onfocus="attack()" style="display:none">Review <img src="https://media.example.test/tracker"></summary>',
      '',
      '<iframe src="https://media.example.test/frame"></iframe>',
      '',
      '<script>attack()</script>',
      '',
      '![Ignored image](https://media.example.test/image)',
      '',
      '[Script link](java&#x73;cript:attack()) and [HTTP link](http://media.example.test/)',
      '',
      '</details>'
    ])

    expect(html).not.toMatch(/untrusted-details|untrusted-style|ontoggle|onfocus|display:none|attack\(\)|<img|<iframe|<script|media\.example\.test|javascript:|href=|src=/i)
    expect(html).toContain('Ignored image')
    expect(html).toContain('Script link')
    expect(html).toContain('HTTP link')
  })

  it('keeps surrounding Markdown readable when a disclosure is unclosed', () => {
    const html = render([
      '**Before**',
      '',
      '<details><summary>Unclosed disclosure</summary>',
      '',
      '**Still readable**',
      '',
      '- A regular list item'
    ])

    expect(html).not.toMatch(/<details|<summary/)
    expect(html).toContain('<strong>Before</strong>')
    expect(html).toContain('<strong>Still readable</strong>')
    expect(html).toContain('<li>A regular list item</li>')
  })
})
