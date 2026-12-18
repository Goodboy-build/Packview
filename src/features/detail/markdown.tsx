import { memo, type ReactNode, useState } from 'react'
import MarkdownRenderer, { type Components, type UrlTransform } from 'react-markdown'
import remarkGfm from 'remark-gfm'

import './markdown.css'

import { errorMessage, workspaceClient } from '@/lib/workspace-client'

interface MarkdownProps {
  text: string
}

const webUrl: UrlTransform = (value, key) => {
  const authority = /^https:\/\/([^/?#]+)/i.exec(value)?.[1]
  if (key !== 'href' || !authority || authority.includes('@')
    || value.includes('\\') || /\p{Cc}/u.test(value)) {
    return undefined
  }

  try {
    const url = new URL(value)
    return url.hostname && !url.username && !url.password ? url.href : undefined
  } catch {
    return undefined
  }
}

interface MarkdownLinkProps {
  href?: string
  children?: ReactNode
}

function MarkdownLink({ href, children }: MarkdownLinkProps) {
  const [error, setError] = useState('')
  if (!href) {
    return <span>{children}</span>
  }

  return (
    <>
      <button
        type='button'
        className='pack-markdown-link'
        title={href}
        onClick={() => {
          setError('')
          void workspaceClient.openMarkdownUrl(href).catch(reason => setError(errorMessage(reason)))
        }}
      >{children}</button>
      {error && <span
        className='pack-markdown-link-error'
        role='alert'
      > {error}</span>}
    </>
  )
}

const components: Components = {
  a: MarkdownLink,
  img: ({ alt }) => alt ? <span>{alt}</span> : null,
  table: ({ children }) => <div className='pack-markdown-table'><table>{children}</table></div>
}

export const Markdown = memo(function Markdown({ text }: MarkdownProps) {
  return (
    <div className='pack-markdown'>
      <MarkdownRenderer
        components={components}
        remarkPlugins={[remarkGfm]}
        skipHtml
        urlTransform={webUrl}
      >{text}</MarkdownRenderer>
    </div>
  )
})
