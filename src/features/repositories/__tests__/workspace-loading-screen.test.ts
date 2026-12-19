import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { WorkspaceLoadingScreen } from '../workspace-loading-screen'

describe('WorkspaceLoadingScreen', () => {
  it('announces workspace restoration with Packview branding', () => {
    const html = renderToStaticMarkup(createElement(WorkspaceLoadingScreen, { exiting: false }))

    expect(html).toContain('alt="Packview"')
    expect(html).toContain('role="status"')
    expect(html).toContain('Restoring workspace…')
    expect(html).not.toContain('data-exiting')
  })

  it('hides the loader from assistive technology while it fades', () => {
    const html = renderToStaticMarkup(createElement(WorkspaceLoadingScreen, { exiting: true }))

    expect(html).toContain('data-exiting="" aria-hidden="true"')
  })
})
