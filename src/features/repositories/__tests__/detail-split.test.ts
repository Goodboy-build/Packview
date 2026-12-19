import { type ComponentProps,createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { DetailSplit } from '../detail-split'

function renderSplit(props: Partial<ComponentProps<typeof DetailSplit>>) {
  return renderToStaticMarkup(createElement(DetailSplit, {
    overview: createElement('section', null, 'Activity overview'),
    detail: createElement('aside', null, 'Selected issue'),
    preferredWidth: 450,
    onResize: () => {},
    ...props
  }))
}

describe('DetailSplit presentation', () => {
  it('keeps the same overview markup when the detail is presented in a portal', () => {
    const closed = renderSplit({
      overlay: true,
      detail: null
    })

    const open = renderSplit({ overlay: true })

    expect(closed).toContain('Activity overview')
    expect(open).toBe(closed)
  })

  it('continues to render the existing split outside drawer mode', () => {
    const markup = renderSplit({})

    expect(markup).toContain('detail-panel')
    expect(markup).not.toContain('detail-drawer')
    expect(markup).toContain('aria-label="Resize detail pane"')
    expect(markup).toContain('aria-valuenow="450"')
    expect(markup).toContain('--detail-stack-width:459px')
  })
})
