import { attachmentId } from '@/lib/attachment-client'

interface MarkdownNode {
  type: string
  children?: MarkdownNode[]
  value?: string
  url?: string
  alt?: string
}

// Read only standalone img tokens. Other raw HTML remains subject to skipHtml.
const imageTag = /<img(?=[\t\n\f\r />])(?:[^<>"']|"[^"]*"|'[^']*')*>/iy
const imageAttribute = /[\t\n\f\r ]+([a-z][a-z0-9-]*)[\t\n\f\r ]*=[\t\n\f\r ]*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/iy
const whitespace = /[\t\n\f\r ]*/y
const allowedAttributes = new Set(['alt', 'src', 'width', 'height'])
const altEntities = {
  '&amp;': '&',
  '&quot;': '"',
  '&apos;': '\'',
  '&lt;': '<',
  '&gt;': '>'
} as const

function decodeAlt(alt: string) {
  return alt.replace(/&(amp|quot|apos|lt|gt|#\d+|#x[0-9a-f]+);/gi, entity => {
    const named = altEntities[entity.toLowerCase() as keyof typeof altEntities]
    if (named !== undefined) {
      return named
    }

    const hex = entity[2]?.toLowerCase() === 'x'
    const value = Number.parseInt(entity.slice(hex ? 3 : 2, -1), hex ? 16 : 10)
    return value > 0 && value <= 0x10ffff && !(value >= 0xd800 && value <= 0xdfff)
      ? String.fromCodePoint(value)
      : '\uFFFD'
  })
}

function parseImage(tag: string): MarkdownNode | undefined {
  const end = tag.endsWith('/>') ? -2 : -1
  const body = tag.slice('<img'.length, end).trimEnd()
  const attributes = new Map<string, string>()
  imageAttribute.lastIndex = 0

  while (imageAttribute.lastIndex < body.length) {
    const match = imageAttribute.exec(body)
    if (!match) {
      return
    }

    const [, name, doubleQuoted, singleQuoted, unquoted] = match
    const key = name.toLowerCase()
    if (!allowedAttributes.has(key) || attributes.has(key)) {
      return
    }

    attributes.set(key, doubleQuoted ?? singleQuoted ?? unquoted)
  }

  const url = attributes.get('src') ?? ''
  const id = attachmentId(url)
  if (!id || url !== `https://github.com/user-attachments/assets/${id}`) {
    return
  }

  return {
    type: 'image',
    url,
    alt: decodeAlt(attributes.get('alt') ?? '')
  }
}

function parseImages(value: string) {
  const nodes: MarkdownNode[] = []
  let offset = 0
  while (offset < value.length) {
    whitespace.lastIndex = offset
    whitespace.exec(value)
    offset = whitespace.lastIndex
    if (offset === value.length) {
      break
    }

    imageTag.lastIndex = offset
    const match = imageTag.exec(value)
    if (!match) {
      return
    }

    const image = parseImage(match[0])
    if (!image) {
      return
    }

    nodes.push(image)
    offset = imageTag.lastIndex
  }

  return nodes.length ? nodes : undefined
}

export function remarkGithubAttachmentImages() {
  return (tree: MarkdownNode) => {
    function convert(node: MarkdownNode): MarkdownNode[] {
      if (node.type === 'html' && node.value) {
        return parseImages(node.value) ?? [node]
      }

      if (node.children) {
        node.children = node.children.flatMap(convert)
      }

      return [node]
    }

    convert(tree)
  }
}
