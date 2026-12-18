import { createContext, memo, type ReactNode, useContext, useState } from 'react'
import MarkdownRenderer, { type Components, type UrlTransform } from 'react-markdown'
import remarkGfm from 'remark-gfm'

import './markdown.css'

import { attachmentId } from '@/lib/attachment-client'
import { errorMessage, workspaceClient } from '@/lib/workspace-client'

import { AttachmentPreview } from './attachment-preview'

interface MarkdownProps {
  text: string
  fullName?: string
}

const webUrl: UrlTransform = (value, key) => {
  if (key === 'src') {
    return attachmentId(value) ? value : undefined
  }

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

const InsideMarkdownLink = createContext(false)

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
      ><InsideMarkdownLink.Provider value>{children}</InsideMarkdownLink.Provider></button>
      {error && <span
        className='pack-markdown-link-error'
        role='alert'
      > {error}</span>}
    </>
  )
}

interface MarkdownImageProps {
  fullName?: string
  alt?: string
  src?: string
}

function MarkdownImage({ alt, src, fullName }: MarkdownImageProps) {
  const insideLink = useContext(InsideMarkdownLink)
  const id = attachmentId(src)
  if (insideLink || !id) {
    return alt ? <span>{alt}</span> : null
  }

  return (
    <AttachmentPreview
      id={id}
      fullName={fullName}
      alt={alt || undefined}
      original={<MarkdownLink href={src}>Open attachment</MarkdownLink>}
    />
  )
}

function markdownComponents(text: string, fullName: string | undefined): Components {
  const lines = text.split(/\r?\n/)
  return {
    a: ({ node, href, children }) => {
      const start = node?.position?.start.line
      const line = start === undefined ? undefined : lines[start - 1]?.trim()
      const id = line === href || line === `<${href}>` ? attachmentId(href) : undefined
      return id
        ? (
          <AttachmentPreview
            id={id}
            fullName={fullName}
            original={<MarkdownLink href={href}>Open attachment</MarkdownLink>}
          />
        )
        : <MarkdownLink href={href}>{children}</MarkdownLink>
    },
    img: ({ alt, src }) => <MarkdownImage
      alt={alt}
      src={src}
      fullName={fullName}
    />,
    table: ({ children }) => <div className='pack-markdown-table'><table>{children}</table></div>
  }
}

export const Markdown = memo(function Markdown({ text, fullName }: MarkdownProps) {
  return (
    <div className='pack-markdown'>
      <MarkdownRenderer
        components={markdownComponents(text, fullName)}
        remarkPlugins={[remarkGfm]}
        skipHtml
        urlTransform={webUrl}
      >{text}</MarkdownRenderer>
    </div>
  )
})
