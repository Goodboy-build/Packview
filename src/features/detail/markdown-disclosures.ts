interface DetailsBlock {
  start: number
  end: number
  summaryStart: number
  summaryEnd: number
  bodyStart: number
  bodyEnd: number
  open: boolean
  children: DetailsBlock[]
}

interface OpeningDetails {
  start: number
  openingEnd: number
  open: boolean
  summaryStart?: number
  summaryEnd?: number
  bodyStart?: number
  children: DetailsBlock[]
}

interface MarkdownNode {
  type: string
  children?: MarkdownNode[]
  value?: string
  alt?: string
  data?: { hName: string, hProperties?: { open: boolean } }
  position?: {
    start: { offset?: number }
    end: { offset?: number }
  }
}

const htmlToken = /<!--[^]*?(?:-->|$)|<\/?[a-z][\w:-]*(?=[\s/>])(?:[^<>"']|"[^"]*"|'[^']*')*>/gi
const openingTag = /^<(details|summary)(?=[\s>])/i
const closingTag = /^<\/(details|summary)\s*>$/i
const attribute = /([^\s=/>]+)(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?/g
const codeToken = /^ {0,3}(?:(`{3,})(?!`)([^`\r\n]*)|(~{3,})(?!~)([^\r\n]*))(?=\r?$)|`+/gm
const maxDepth = 32

function escaped(text: string, index: number) {
  let start = index
  while (text[start - 1] === '\\') {
    start--
  }

  return (index - start) % 2 !== 0
}

function codeRanges(text: string): Array<[start: number, end: number]> {
  const ranges: Array<[number, number]> = []
  const tokens = [...text.matchAll(codeToken)]
  const closingTicks = new Map<number, number>()
  const nextTick = new Map<number, number>()

  // Inline code uses an exact-length closing run. Index it once to avoid
  // repeatedly searching the same Markdown when a run is unmatched.
  for (let index = tokens.length - 1; index >= 0; index--) {
    const token = tokens[index]
    if (token[1] || token[3]) {
      continue
    }

    const length = token[0].length
    const next = closingTicks.get(length)
    if (next !== undefined) {
      nextTick.set(index, next)
    }

    closingTicks.set(length, index)
  }

  for (let index = 0; index < tokens.length; index++) {
    const [token, backticks, , tildes] = tokens[index]
    const fence = backticks ?? tildes
    const start = tokens[index].index
    if (fence) {
      let close = index + 1
      while (close < tokens.length) {
        const [, closingTicks, ticksTail, closingTildes, tildesTail] = tokens[close]
        const candidate = closingTicks ?? closingTildes
        if (candidate?.[0] === fence[0] && candidate.length >= fence.length && !(ticksTail ?? tildesTail).trim()) {
          break
        }

        close++
      }

      ranges.push([start, close === tokens.length ? text.length : tokens[close].index + tokens[close][0].length])
      index = close
    } else if (!fence && !escaped(text, start)) {
      const close = nextTick.get(index)
      if (close === undefined) {
        continue
      }

      // A blank line ends inline parsing even when a matching run follows.
      if (/\r?\n[\t ]*\r?\n/.test(text.slice(start + token.length, tokens[close].index))) {
        continue
      }

      ranges.push([start, tokens[close].index + tokens[close][0].length])
      index = close
    }
  }

  return ranges
}

function markdownDisclosures(text: string): DetailsBlock[] {
  const ranges = codeRanges(text)
  const stack: OpeningDetails[] = []
  const blocks: DetailsBlock[] = []
  let codeIndex = 0
  let lineEnd = -1
  let protectedLine = false
  let rawTextTag: string | undefined

  for (const match of text.matchAll(htmlToken)) {
    const [token] = match
    const start = match.index
    const end = start + token.length
    if (start > lineEnd) {
      const lineStart = text.lastIndexOf('\n', start - 1) + 1
      const nextLine = text.indexOf('\n', start)
      lineEnd = nextLine < 0 ? text.length : nextLine
      protectedLine = /^(?: {4}| {0,3}[\t>])/.test(text.slice(lineStart, lineStart + 4))
    }

    while (codeIndex < ranges.length && ranges[codeIndex][1] <= start) {
      codeIndex++
    }

    if (protectedLine || escaped(text, start) || (ranges[codeIndex]?.[0] ?? Infinity) <= start) {
      continue
    }

    if (rawTextTag) {
      if (/^<\/([a-z]+)\s*>$/i.exec(token)?.[1]?.toLowerCase() === rawTextTag) {
        rawTextTag = undefined
      }

      continue
    }

    rawTextTag = /^<(script|style|textarea|pre)(?=[\s>])/i.exec(token)?.[1]?.toLowerCase()
    const opening = openingTag.exec(token)?.[1]?.toLowerCase()
    const closing = closingTag.exec(token)?.[1]?.toLowerCase()
    const current = stack.at(-1)

    if (opening === 'details' && !token.endsWith('/>')) {
      if (stack.length === maxDepth) {
        return []
      }

      stack.push({
        start,
        openingEnd: end,
        children: [],
        open: [...token.slice('<details'.length, -1).matchAll(attribute)]
          .some(([, name]) => name.toLowerCase() === 'open')
      })
    } else if (opening === 'summary' && current && !current.summaryStart
      && !text.slice(current.openingEnd, start).trim() && !token.endsWith('/>')) {
      current.summaryStart = end
    } else if (closing === 'summary' && current?.summaryStart && current.summaryEnd === undefined) {
      current.summaryEnd = start
      current.bodyStart = end
    } else if (closing === 'details' && current) {
      stack.pop()
      if (current.summaryStart !== undefined && current.summaryEnd !== undefined && current.bodyStart !== undefined
        && text.slice(current.summaryStart, current.summaryEnd).trim()) {
        const parent = stack.at(-1)
        const siblings = parent?.children ?? blocks
        siblings.push({
          start: current.start,
          end,
          summaryStart: current.summaryStart,
          summaryEnd: current.summaryEnd,
          bodyStart: current.bodyStart,
          bodyEnd: start,
          open: current.open,
          children: current.children
        })
      }
    }
  }

  return blocks
}

type Marker = { type: 'start', open: boolean } | { type: 'summary' | 'end' }

export function prepareMarkdownDisclosures(text: string) {
  const blocks = /<details(?=[\s>])/i.test(text) ? markdownDisclosures(text) : []
  if (!blocks.length) {
    return {
      source: text,
      plugin: () => undefined
    }
  }

  const markers = new Map<number, Marker>()
  let source = ''

  function addMarker(marker: Marker) {
    source += '\n\n'
    markers.set(source.length, marker)
    // A skipped HTML comment stays invisible if Markdown consumes the marker
    // as part of another block. The map, rather than its spelling, identifies it.
    source += '<!-- -->\n\n'
  }

  function appendBlocks(start: number, end: number, children: DetailsBlock[]) {
    let cursor = start
    for (const block of children) {
      source += text.slice(cursor, block.start)
      addMarker({
        type: 'start',
        open: block.open
      })

      source += text.slice(block.summaryStart, block.summaryEnd).trim()
      addMarker({ type: 'summary' })
      appendBlocks(block.bodyStart, block.bodyEnd, block.children)
      addMarker({ type: 'end' })
      cursor = block.end
    }

    source += text.slice(cursor, end)
  }

  appendBlocks(0, text.length, blocks)
  return {
    source,
    plugin: () => (tree: MarkdownNode) => groupDisclosures(tree, markers)
  }
}

function summaryContent(nodes: MarkdownNode[]): MarkdownNode[] {
  return nodes.flatMap(node => {
    switch (node.type) {
      case 'text':
      case 'inlineCode':
      case 'break':
        return [node]
      case 'strong':
      case 'emphasis':
      case 'delete':
        return [{
          ...node,
          children: summaryContent(node.children ?? [])
        }]
      case 'image':
      case 'imageReference':
        return [{
          type: 'text',
          value: node.alt ?? ''
        }]
      default:
        return summaryContent(node.children ?? [])
    }
  })
}

function groupDisclosures(tree: MarkdownNode, markers: Map<number, Marker>) {
  if (!tree.children || markers.size === 0) {
    return
  }

  const children: MarkdownNode[] = []
  const stack: Array<{ details: MarkdownNode, summary: boolean }> = []
  for (const node of tree.children) {
    const start = node.position?.start.offset
    const marker = node.type === 'html' && node.value === '<!-- -->' && start !== undefined ? markers.get(start) : undefined
    const current = stack.at(-1)
    if (marker?.type === 'start') {
      stack.push({
        details: {
          type: 'disclosure',
          data: {
            hName: 'details',
            hProperties: { open: marker.open }
          },
          children: []
        },
        summary: true
      })
    } else if (marker?.type === 'summary' && current?.summary) {
      current.details.children = [{
        type: 'disclosureSummary',
        data: { hName: 'summary' },
        children: summaryContent(current.details.children ?? [])
      }]

      current.summary = false
    } else if (marker?.type === 'end' && current && !current.summary) {
      stack.pop()
      const siblings = stack.at(-1)?.details.children ?? children
      siblings.push(current.details)
    } else {
      (current?.details.children ?? children).push(node)
    }
  }

  // The marker comments must all be recognized. For example, an unclosed
  // raw HTML block may consume them before this pass ever sees them.
  if (!stack.length) {
    tree.children = children
  }
}
