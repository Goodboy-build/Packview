import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'

import { Markdown } from '../markdown'

const attachment = 'https://github.com/user-attachments/assets/01234567-89ab-cdef-0123-456789abcdef'
const render = (text: string) => renderToStaticMarkup(createElement(Markdown, { text }))

it('renders attachment controls for bare, angle and Markdown image syntax', () => {
  const html = render(`${attachment}\n<${attachment}>\n\n![Recording](${attachment})`)

  expect(html.match(/class="pack-attachment"/g)).toHaveLength(3)
  expect(html.match(/aria-label="Open attachment"/g)).toHaveLength(3)
  expect(html.match(/<svg\b[^>]*aria-hidden="true"/g)).toHaveLength(3)
  expect(html).not.toContain('>Open attachment<')
  expect(html).not.toMatch(/<img|<video|src=/)
})

it('preserves labeled and embedded links and rejects lookalike origins or modified URLs', () => {
  const html = render([
    `[View attachment](${attachment})`,
    `See ${attachment} for context.`,
    `![Remote](${attachment.replace('github.com', 'other.example')})`,
    `${attachment}?modified=true`,
    attachment.replace('github.com', 'github.com:443')
  ].join('\n\n'))

  expect(html).toContain('>View attachment</button>')
  expect(html).toContain('>Remote</span>')
  expect(html).not.toContain('pack-attachment')
})

it('keeps linked attachment images as their alt text link label', () => {
  const html = render(`[![Recording](${attachment})](https://example.test/recording)`)

  expect(html.match(/<button\b/g)).toHaveLength(1)
  expect(html).toContain('>Recording</span></button>')
})
