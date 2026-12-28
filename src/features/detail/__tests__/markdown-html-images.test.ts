import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { Markdown } from '../markdown'

const attachment = 'https://github.com/user-attachments/assets/a1b23456-7890-4abc-8def-0123456789ab'
const render = (text: string) => renderToStaticMarkup(createElement(Markdown, { text }))

describe('GitHub HTML attachment images', () => {
  it('recognizes the image markup GitHub inserts, with no raw remote image in the webview', () => {
    const html = render(`<img width="598" height="885" alt="image" src="${attachment}" />`)

    expect(html).toContain('class="pack-attachment"')
    expect(html).toContain(`aria-label="Open attachment" title="${attachment}"><svg`)
    expect(html).not.toMatch(/<img|src=|width="598"|height="885"/)
  })

  it('keeps a standalone image between surrounding Markdown blocks', () => {
    const html = render([
      '## Header',
      '',
      `<img width="598" height="885" alt="image" src="${attachment}" />`,
      '',
      'Footer paragraph.'
    ].join('\n'))

    expect(html).toMatch(/<h2>Header<\/h2>[\s\S]*class="pack-attachment"[\s\S]*<p>Footer paragraph\.<\/p>/)
  })

  it('keeps text on either side of an inline attachment image', () => {
    const html = render(`Before <img alt="Inline example" src="${attachment}"> after.`)

    expect(html).toMatch(/<p>Before <span class="pack-attachment"[\s\S]* after\.<\/p>/)
    expect(html).not.toContain('<img')
  })

  it('keeps neighboring Markdown and recognizes multiple images in a disclosure', () => {
    const html = render([
      '<details><summary>Images from QA</summary>',
      '',
      '**Before**',
      '',
      `<img src='${attachment}' alt='First capture'><img alt='Second capture' src='${attachment}'>`,
      '',
      'After',
      '',
      '</details>'
    ].join('\n'))

    expect(html).toMatch(/<details[^>]*>\s*<summary[^>]*>Images from QA<\/summary>/)
    expect(html).toContain('<strong>Before</strong>')
    expect(html).toContain('<p>After</p>')
    expect(html.match(/class="pack-attachment"/g)).toHaveLength(2)
  })

  it('keeps a linked image as an alt-text label without a second action', () => {
    const html = render(`[<img src="${attachment}" alt="Preview &amp; notes">](https://docs.example.test/preview)`)

    expect(html.match(/<button\b/g)).toHaveLength(1)
    expect(html).toContain('Preview &amp; notes')
    expect(html).not.toContain('pack-attachment')
  })

  it('does not make previews for lookalike or altered destinations and drops unsafe attributes', () => {
    const invalid = [
      attachment.replace('github.com', 'other.example'),
      attachment.replace('github.com', 'github.com.other.example'),
      attachment.replace('github.com', 'github.com:443'),
      `${attachment}?modified=true`,
      `${attachment}#section`,
      attachment.replace('https://', 'http://'),
      'javascript:attack()',
      'data:image/svg+xml;base64,PHN2Zy8+'
    ]

    const invalidHtml = render(invalid.map(url => `<img src="${url}" alt="Untrusted">`).join('\n\n'))
    expect(invalidHtml).not.toMatch(/pack-attachment|<img|src=|href=/)

    const guarded = render(`<img src="${attachment}" onerror="attack()" srcset="https://other.example/track 1x" style="display:none" alt="Safe file">\n\n<iframe src="https://other.example/frame"></iframe>`)
    expect(guarded).not.toMatch(/<img|<iframe|onerror|srcset|display:none|attack\(\)|other\.example/)
  })

  it('leaves examples in code and keeps an image within raw script inert', () => {
    const tag = `<img src="${attachment}" alt="Example">`
    const html = render([
      `Literal \`${tag}\`.`,
      '',
      '```html',
      tag,
      '```',
      '',
      `<script>${tag}</script>`
    ].join('\n'))

    expect(html.match(/&lt;img/g)).toHaveLength(2)
    expect(html).not.toMatch(/pack-attachment|<img|<script/)
  })
})
