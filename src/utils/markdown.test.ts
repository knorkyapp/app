import { describe, it, expect } from 'vitest'
import { parseMarkdown, type MdElement, type MdNode } from './markdown'

/** A compact shape for assertions: `p[strong[Hi]]`. */
function shape(nodes: MdNode[]): string {
  return nodes
    .map((n) => (typeof n === 'string' ? n : `${n.tag || '_'}[${shape(n.children)}]`))
    .join('')
}

function first(nodes: MdNode[]): MdElement {
  return nodes[0] as MdElement
}

/** Depth-first search for the first element with this tag. */
function find(nodes: MdNode[], tag: string): MdElement | undefined {
  for (const node of nodes) {
    if (typeof node === 'string') continue
    if (node.tag === tag) return node
    const hit = find(node.children, tag)
    if (hit) return hit
  }
  return undefined
}

describe('parseMarkdown', () => {
  it('gives nothing back for empty or blank input', () => {
    expect(parseMarkdown('')).toEqual([])
    expect(parseMarkdown('   \n  ')).toEqual([])
  })

  it('renders the usual inline marks', () => {
    expect(shape(parseMarkdown('**bold** and _italic_ and ~~gone~~ and `code`'))).toBe(
      'p[strong[bold] and em[italic] and s[gone] and code[code]]',
    )
  })

  it('keeps headings, lists, quotes and rules', () => {
    expect(shape(parseMarkdown('## Steps'))).toBe('h2[Steps]')
    expect(shape(parseMarkdown('- one\n- two'))).toBe('ul[li[one]li[two]]')
    expect(shape(parseMarkdown('1. one'))).toBe('ol[li[one]]')
    expect(shape(parseMarkdown('> quoted'))).toBe('blockquote[p[quoted]]')
    expect(shape(parseMarkdown('---'))).toBe('hr[]')
  })

  // a tight list must not gain the paragraph markdown-it marks as hidden
  it('does not wrap tight list items in a paragraph', () => {
    expect(shape(parseMarkdown('- one\n- two'))).not.toContain('p[')
  })

  it('renders a fenced block as pre > code, keeping the source verbatim', () => {
    const nodes = parseMarkdown('```ts\nconst a = 1 < 2\n```')
    expect(shape(nodes)).toBe('pre[code[const a = 1 < 2\n]]')
  })

  it('keeps tables', () => {
    const nodes = parseMarkdown('| a | b |\n| - | - |\n| 1 | 2 |')
    expect(shape(nodes)).toBe('table[thead[tr[th[a]th[b]]]tbody[tr[td[1]td[2]]]]')
  })

  // Both editors treat a single newline as a break; CommonMark would fold it
  // into a space and run the two lines together.
  it('turns a single newline into a line break', () => {
    expect(shape(parseMarkdown('one\ntwo'))).toBe('p[onebr[]two]')
  })

  describe('links', () => {
    it('keeps the href and the title', () => {
      const link = find(parseMarkdown('[docs](https://example.com "Docs")'), 'a')!
      expect(link.attrs).toEqual({ href: 'https://example.com', title: 'Docs' })
      expect(link.children).toEqual(['docs'])
    })

    it('links bare URLs, the way both providers do', () => {
      const link = find(parseMarkdown('see https://example.com/x now'), 'a')!
      expect(link.attrs.href).toBe('https://example.com/x')
    })

    // markdown-it's validateLink refuses these outright: the link never parses,
    // so the source stays on screen as the text it was and no anchor exists to
    // be clicked at all.
    it('refuses a javascript: href', () => {
      const nodes = parseMarkdown('[click](javascript:alert(1))')
      expect(find(nodes, 'a')).toBeUndefined()
      expect(shape(nodes)).toContain('click')
    })

    it('refuses a data: href that is not an image', () => {
      const nodes = parseMarkdown('[x](data:text/html;base64,PHNjcmlwdD4=)')
      expect(find(nodes, 'a')).toBeUndefined()
    })

    it('refuses a javascript: image source too', () => {
      const nodes = parseMarkdown('![x](javascript:alert(1))')
      expect(find(nodes, 'img-link')).toBeUndefined()
    })
  })

  describe('safety', () => {
    it('never turns raw HTML into elements', () => {
      const nodes = parseMarkdown('<script>alert(1)</script>')
      expect(shape(nodes)).toContain('alert(1)')
      expect(JSON.stringify(nodes)).not.toContain('"tag":"script"')
    })

    it('leaves an injected img tag as text, so no handler can be attached', () => {
      const nodes = parseMarkdown('<img src=x onerror="alert(1)">')
      expect(JSON.stringify(nodes)).not.toContain('"tag":"img"')
      expect(JSON.stringify(nodes)).not.toContain('onerror"')
    })

    it('drops attributes it was not asked to keep', () => {
      // markdown-it puts text-align on aligned table cells; we do not carry it
      const nodes = parseMarkdown('| a |\n| --: |\n| 1 |')
      expect(JSON.stringify(nodes)).not.toContain('text-align')
    })
  })

  describe('images', () => {
    it('becomes a link out rather than a fetched image', () => {
      const node = find(
        parseMarkdown('![a screenshot](https://uploads.linear.app/x.png)'),
        'img-link',
      )!
      expect(node.attrs.href).toBe('https://uploads.linear.app/x.png')
      expect(node.children).toEqual(['a screenshot'])
    })

    it('carries no label when the alt text is empty', () => {
      const node = find(parseMarkdown('![](https://uploads.linear.app/x.png)'), 'img-link')!
      expect(node.children).toEqual([])
    })
  })

  describe('task lists', () => {
    it('lifts the marker off the item and records its state', () => {
      const list = first(parseMarkdown('- [ ] open\n- [x] done'))
      const [open, done] = list.children as MdElement[]
      expect(open.attrs.checked).toBe('false')
      expect(shape(open.children)).toBe('open')
      expect(done.attrs.checked).toBe('true')
      expect(shape(done.children)).toBe('done')
    })

    it('leaves an ordinary list item alone', () => {
      const list = first(parseMarkdown('- just an item'))
      expect((list.children[0] as MdElement).attrs.checked).toBeUndefined()
    })

    it('finds the marker through the paragraph of a loose list', () => {
      const list = first(parseMarkdown('- [x] done\n\n- [ ] open'))
      const [done, open] = list.children as MdElement[]
      expect(done.attrs.checked).toBe('true')
      expect(open.attrs.checked).toBe('false')
      expect(shape(done.children)).toBe('p[done]')
    })
  })
})
