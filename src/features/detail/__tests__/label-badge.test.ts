import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { LabelBadge } from '../label-badge'

function luminance(channels: number[]) {
  return channels.reduce((sum, value, index) => {
    const channel = value / 255
    return sum + [0.2126, 0.7152, 0.0722][index] * (
      channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
    )
  }, 0)
}

describe('LabelBadge', () => {
  it.each(['d73a4a', '008672', 'a2eeef', '240754', '3c172e', '000000', 'ffffff', 'FFB452'])(
    'keeps GitHub color %s readable on the normal, hovered and selected rows',
    color => {
      const markup = renderToStaticMarkup(createElement(LabelBadge, {
        label: {
          name: 'design',
          color
        }
      }))

      const foreground = (markup.match(/style="color:rgb\((\d+ \d+ \d+)\)/)?.[1] ?? '').split(' ').map(Number)
      const tint = [0, 2, 4].map(offset => Number.parseInt(color.slice(offset, offset + 2), 16))
      const alpha = 31 / 255

      expect(markup).toContain(`border-color:rgb(${foreground.join(' ')} / 0.26)`)
      expect(markup).toContain(`background-color:#${color}1f`)
      expect(markup).toContain('>design</span>')

      const sortedChannels = [0, 1, 2].sort((a, b) => tint[a] - tint[b])
      const [darkest, middle, brightest] = sortedChannels
      expect(foreground[darkest]).toBeLessThanOrEqual(foreground[middle])
      expect(foreground[middle]).toBeLessThanOrEqual(foreground[brightest])
      if (tint[darkest] !== tint[brightest]) {
        expect(foreground[darkest]).toBeLessThan(foreground[brightest])
      }

      for (const surface of [[3, 10, 16], [6, 18, 27], [17, 45, 61]]) {
        const background = surface.map((value, index) => value * (1 - alpha) + tint[index] * alpha)
        expect((luminance(foreground) + 0.05) / (luminance(background) + 0.05)).toBeGreaterThanOrEqual(4.5)
      }
    }
  )

  it('keeps dark plum visibly chromatic without changing its fill tint', () => {
    const markup = renderToStaticMarkup(createElement(LabelBadge, {
      label: {
        name: 'security',
        color: '3c172e'
      }
    }))

    const [red, green, blue] = (markup.match(/style="color:rgb\((\d+ \d+ \d+)\)/)?.[1] ?? '').split(' ').map(Number)

    expect(red - green).toBeGreaterThan(35)
    expect(blue - green).toBeGreaterThan(20)
    expect(markup).toContain('background-color:#3c172e1f')
  })

  it('keeps the full name available when truncating a label', () => {
    const name = 'a long label for release management'
    const markup = renderToStaticMarkup(createElement(LabelBadge, {
      label: {
        name,
        color: 'd73a4a'
      },
      truncate: true
    }))

    expect(markup).toContain(' truncate')
    expect(markup).toContain(`title="${name}"`)
    expect(markup).toContain(`>${name}</span>`)
  })

  it.each([null, 'red', '#ffb452', 'fff', '000000; color:red'])(
    'uses the default styling for invalid or missing color %s',
    color => {
      const markup = renderToStaticMarkup(createElement(LabelBadge, {
        label: {
          name: 'bug',
          color
        }
      }))

      expect(markup).not.toContain('style=')
      expect(markup).toContain('>bug</span>')
    }
  )
})
