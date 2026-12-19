interface MarkdownNode {
  type: string
  children?: MarkdownNode[]
  value?: string
  url?: string
  data?: { hProperties: Record<string, string> }
  position?: {
    start: { offset?: number }
    end: { offset?: number }
  }
}

const numberedToken = /#([1-9]\d*)/g
const qualifiedRepo = /[a-z0-9-]{1,39}\/[a-z0-9_.-]{1,100}$/i
const invalidPrefix = /[\p{L}\p{N}_/.#@:=%-]/u
const invalidSuffix = /^[\p{L}\p{N}_/#-]|^\.\d/u

export function markdownReferences(text: string, fullName: string | undefined) {
  return () => (tree: MarkdownNode) => {
    function linkReferences(node: MarkdownNode): MarkdownNode[] {
      if (['link', 'linkReference', 'image', 'imageReference', 'code', 'inlineCode', 'html'].includes(node.type)) {
        return [node]
      }

      if (node.children) {
        node.children = node.children.flatMap(linkReferences)
      }

      const start = node.position?.start.offset
      const end = node.position?.end.offset
      if (node.type !== 'text' || node.value === undefined || start === undefined || end === undefined) {
        return [node]
      }

      const raw = text.slice(start, end)
      const sourceTokens = [...raw.matchAll(numberedToken)].filter(match =>
        raw[match.index - 1] !== '&' || raw[match.index + match[0].length] !== ';')

      const renderedTokens = [...node.value.matchAll(numberedToken)]
      if (sourceTokens.length !== renderedTokens.length
        || sourceTokens.some(([token], index) => token !== renderedTokens[index][0])) {
        return [node]
      }

      // Scan words once so mentions embedded in otherwise unrecognized URLs stay inert.
      const urlRanges = [...raw.matchAll(/\S+/g)].filter(([word]) => /:\/\/|www\./i.test(word))
      let urlIndex = 0
      const children: MarkdownNode[] = []
      let endOfText = 0

      for (const [tokenIndex, match] of sourceTokens.entries()) {
        const [token, id] = match
        const preceding = raw.slice(Math.max(0, match.index - 142), match.index)
        const repoPrefix = qualifiedRepo.exec(preceding)?.[0]
        const repo = repoPrefix ?? fullName
        const startOfLabel = match.index - (repoPrefix?.length ?? 0)
        const endOfLabel = match.index + token.length
        let escapes = 0
        while (raw[startOfLabel - escapes - 1] === '\\') {
          escapes++
        }

        while (urlIndex < urlRanges.length && urlRanges[urlIndex].index + urlRanges[urlIndex][0].length <= startOfLabel) {
          urlIndex++
        }

        const cssColor = !repoPrefix && [3, 4, 6, 8].includes(id.length)
          && /(?:color|background|border|fill|stroke)(?:-[a-z]+)*\s*:\s*$/i.test(preceding)

        if (!repo || /\/\.{1,2}$/.test(repo) || !Number.isSafeInteger(Number(id)) || escapes % 2 || cssColor
          || invalidPrefix.test(raw[startOfLabel - escapes - 1] ?? '')
          || invalidSuffix.test(raw.slice(endOfLabel, endOfLabel + 2))
          || (urlRanges[urlIndex]?.index ?? Infinity) <= startOfLabel) {
          continue
        }

        const label = raw.slice(startOfLabel, endOfLabel)
        const index = renderedTokens[tokenIndex].index - (repoPrefix?.length ?? 0)
        if (node.value.slice(index, index + label.length) !== label) {
          continue
        }

        children.push({
          type: 'text',
          value: node.value.slice(endOfText, index)
        }, {
          type: 'link',
          url: `https://github.com/${repo}/issues/${id}`,
          data: {
            hProperties: {
              'data-pack-reference-repo': repo,
              'data-pack-reference-number': id
            }
          },
          children: [{
            type: 'text',
            value: label
          }]
        })

        endOfText = index + label.length
      }

      return children.length
        ? [...children, {
          type: 'text',
          value: node.value.slice(endOfText)
        }]
        : [node]
    }

    linkReferences(tree)
  }
}
