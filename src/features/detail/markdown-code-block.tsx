import { type ReactNode, useRef } from 'react'

import { CopyTextButton } from './copy-text-button'

interface MarkdownCodeBlockProps {
  children?: ReactNode
}

export function MarkdownCodeBlock({ children }: MarkdownCodeBlockProps) {
  const block = useRef<HTMLPreElement>(null)

  return (
    <div className='pack-markdown-code-block'>
      <div className='pack-markdown-code-toolbar'>
        <CopyTextButton
          label='Copy code'
          getText={() => block.current?.textContent}
          className='shrink-0 text-muted-foreground'
          statusFirst
        />
      </div>
      <pre ref={block}>{children}</pre>
    </div>
  )
}
