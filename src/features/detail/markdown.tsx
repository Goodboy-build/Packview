import { createContext, memo, type ReactNode, useContext, useState } from 'react'
import MarkdownRenderer, { type Components, type UrlTransform } from 'react-markdown'
import { ExternalLink } from 'lucide-react'
import remarkGfm from 'remark-gfm'

import './markdown.css'

import type { ConversationReference } from './linked-conversation'

import { attachmentId } from '@/lib/attachment-client'
import { errorMessage, workspaceClient } from '@/lib/workspace-client'

import { AttachmentPreview } from './attachment-preview'
import { MarkdownCodeBlock } from './markdown-code-block'
import { prepareMarkdownDisclosures } from './markdown-disclosures'
import { markdownReferences } from './markdown-references'
import { remarkGithubAttachmentImages } from './remark-github-attachment-images'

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
  label?: string
  reference?: ConversationReference
  children?: ReactNode
}

const InsideMarkdownLink = createContext(false)

export const MarkdownConversationContext = createContext<
  ((href: string, reference?: ConversationReference, origin?: HTMLElement) => boolean) | undefined
>(undefined)

function MarkdownLink({ href, label, reference, children }: MarkdownLinkProps) {
  const openConversation = useContext(MarkdownConversationContext)
  const [error, setError] = useState('')
  if (!href) {
    return <span>{children}</span>
  }

  return (
    <>
      <button
        type='button'
        className='pack-markdown-link'
        aria-label={label}
        title={href}
        onClick={event => {
          setError('')
          if (!openConversation?.(href, reference, event.currentTarget)) {
            void workspaceClient.openMarkdownUrl(href).catch(reason => setError(errorMessage(reason)))
          }
        }}
      ><InsideMarkdownLink.Provider value>{children}</InsideMarkdownLink.Provider></button>
      {error && <span
        className='pack-markdown-link-error'
        role='alert'
      > {error}</span>}
    </>
  )
}

interface AttachmentLinkProps {
  href?: string
}

function AttachmentLink({ href }: AttachmentLinkProps) {
  return (
    <MarkdownLink
      href={href}
      label='Open attachment'
    >
      <ExternalLink
        className='size-3.5'
        aria-hidden='true'
      />
    </MarkdownLink>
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
      original={<AttachmentLink href={src} />}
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
      const repo = node?.properties['data-pack-reference-repo']
      const number = node?.properties['data-pack-reference-number']
      const reference = typeof repo === 'string' && typeof number === 'string'
        ? {
          repo,
          number: Number(number)
        }
        : undefined

      return id
        ? (
          <AttachmentPreview
            id={id}
            fullName={fullName}
            original={<AttachmentLink href={href} />}
          />
        )
        : <MarkdownLink
          href={href}
          reference={reference}
        >{children}</MarkdownLink>
    },
    img: ({ alt, src }) => <MarkdownImage
      alt={alt}
      src={src}
      fullName={fullName}
    />,
    table: ({ children }) => <div className='pack-markdown-table'><table>{children}</table></div>,
    pre: ({ children }) => <MarkdownCodeBlock>{children}</MarkdownCodeBlock>
  }
}

export const Markdown = memo(function Markdown({ text, fullName }: MarkdownProps) {
  const { source, plugin } = prepareMarkdownDisclosures(text)

  return (
    <div className='pack-markdown'>
      <MarkdownRenderer
        components={markdownComponents(source, fullName)}
        remarkPlugins={[remarkGfm, remarkGithubAttachmentImages, markdownReferences(source, fullName), plugin]}
        skipHtml
        urlTransform={webUrl}
      >{source}</MarkdownRenderer>
    </div>
  )
})
