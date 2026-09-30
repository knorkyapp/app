import MarkdownIt, { type Token } from 'markdown-it'

/**
 * Markdown → a small tree of allow-listed elements.
 *
 * Issue descriptions come from Linear and GitHub, which means from whoever
 * filed the issue. The app runs in a Tauri webview with no CSP, where injected
 * script would reach `__TAURI_INTERNALS__` and through it the database and the
 * stored provider tokens — so the output must be safe by construction, not by
 * being scrubbed afterwards. Three things enforce that:
 *
 *  1. `html: false` — markdown-it never parses raw HTML, so `<script>` in a
 *     description stays the six characters the author typed.
 *  2. Every tag and attribute here is allow-listed; anything else is dropped
 *     and its children kept, so a future plugin cannot widen the output.
 *  3. The tree is turned into vnodes (see MarkdownView), never into an HTML
 *     string — there is no `v-html` anywhere in the path.
 *
 * markdown-it's own `validateLink` covers the remaining vector by refusing
 * `javascript:`, `vbscript:`, `file:` and non-image `data:` hrefs.
 */

/** A text run, or an element with allow-listed attributes. */
export type MdNode = string | MdElement

export interface MdElement {
  /**
   * An HTML tag, or `'img-link'` — the one node with no HTML equivalent, since
   * an image is shown as a link out rather than fetched. See `image()`.
   */
  tag: string
  attrs: Record<string, string>
  children: MdNode[]
}

const md = new MarkdownIt({
  html: false,
  // Issue descriptions are full of bare URLs pasted from a browser; both
  // providers turn them into links, so leaving them as text would look broken.
  linkify: true,
  typographer: false,
})

/** Tags we are prepared to render. Everything else degrades to its children. */
const TAGS = new Set([
  'p',
  'br',
  'hr',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'strong',
  'em',
  's',
  'code',
  'pre',
  'blockquote',
  'ul',
  'ol',
  'li',
  'a',
  'table',
  'thead',
  'tbody',
  'tr',
  'th',
  'td',
])

/**
 * Attributes worth keeping, by tag. Table cells lose markdown-it's inline
 * `text-align` style — an attribute we would have to parse to trust, for an
 * alignment nobody reads a bug report for.
 */
const ATTRS: Record<string, readonly string[]> = {
  a: ['href', 'title'],
  ol: ['start'],
}

function element(tag: string, children: MdNode[] = [], attrs: Record<string, string> = {}) {
  return { tag, attrs, children }
}

function attrsOf(token: Token): Record<string, string> {
  const allowed = ATTRS[token.tag] ?? []
  const out: Record<string, string> = {}
  for (const name of allowed) {
    // attrGet is typed string | number | null — `start` on an ordered list is
    // the numeric one
    const value = token.attrGet(name)
    if (value) out[name] = String(value)
  }
  return out
}

/**
 * The leaf tokens — the ones that carry content rather than open a block.
 * Returns null for tokens that contribute nothing (`html_block` cannot appear
 * with `html: false`, but dropping it costs nothing and says what we expect).
 */
function leaf(token: Token): MdNode[] | null {
  switch (token.type) {
    case 'inline':
      return build(token.children ?? [])
    case 'text':
      return token.content ? [token.content] : []
    // Both providers' editors treat a single newline as a line break, so a
    // softbreak is one here too — CommonMark would fold it into a space.
    case 'softbreak':
    case 'hardbreak':
      return [element('br')]
    case 'code_inline':
      return [element('code', [token.content])]
    case 'fence':
    case 'code_block':
      return [element('pre', [element('code', [token.content])])]
    case 'hr':
      return [element('hr')]
    case 'image':
      return [image(token)]
    default:
      return null
  }
}

/**
 * Images are shown as a link, not fetched. Linear's attachments live behind an
 * authenticated host (`uploads.linear.app`) so an `<img>` would show a broken
 * frame, and loading remote images from a panel this narrow would trade a
 * request to a third party for something nobody can read anyway.
 */
function image(token: Token): MdElement {
  const src = String(token.attrGet('src') ?? '')
  const alt = token.content.trim()
  return element('img-link', alt ? [alt] : [], src ? { href: src } : {})
}

const TASK_ITEM = /^\[([ xX])\]\s+/

/**
 * Linear and GitHub both write checklists as `- [ ] item`. markdown-it leaves
 * the brackets as plain text, so the marker is lifted onto the item here and
 * taken off the text — the renderer draws a box instead.
 */
function markTaskItem(item: MdElement): void {
  const state = takeMarker(item)
  if (state) item.attrs.checked = state
}

/** Descend to the item's first text run — through the paragraph a loose list
 *  wraps it in; a tight one has none — and strip the marker from it. */
function takeMarker(node: MdElement): string | null {
  const first = node.children[0]
  if (typeof first === 'string') {
    const match = TASK_ITEM.exec(first)
    if (!match) return null
    node.children[0] = first.slice(match[0].length)
    return match[1] === ' ' ? 'false' : 'true'
  }
  if (first && first.tag === 'p') return takeMarker(first)
  return null
}

function build(tokens: Token[]): MdNode[] {
  const root = element('')
  const stack: MdElement[] = [root]

  for (const token of tokens) {
    const top = stack[stack.length - 1]

    if (token.nesting === 1) {
      // An unknown block still holds its children; only the wrapper is dropped.
      // `hidden` is markdown-it's marker for the paragraph a tight list would
      // otherwise gain — dropping it keeps such lists tight.
      const tag = !token.hidden && TAGS.has(token.tag) ? token.tag : ''
      const el = element(tag, [], tag ? attrsOf(token) : {})
      top.children.push(el)
      stack.push(el)
      continue
    }

    if (token.nesting === -1) {
      const closed = stack.pop()
      if (!closed) continue
      if (closed.tag === 'li') markTaskItem(closed)
      // A dropped wrapper leaves nothing behind: its children move up into the
      // parent, so the tree the renderer walks holds only real elements. The
      // parent is read after the pop — `top` is the element being closed.
      if (closed.tag === '') {
        const parent = stack[stack.length - 1]
        parent.children.pop()
        parent.children.push(...closed.children)
      }
      continue
    }

    const nodes = leaf(token)
    if (nodes) top.children.push(...nodes)
  }

  return root.children
}

/** Parse markdown into the renderable tree. Empty input yields no nodes. */
export function parseMarkdown(source: string): MdNode[] {
  if (!source.trim()) return []
  return build(md.parse(source, {}))
}
