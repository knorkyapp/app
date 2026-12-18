import type { Note } from '@/domain/notes'
import { parseMarkdown, type MdNode } from '@/utils/markdown'

/** Only the start of a note is rendered for its card: a note can hold 200 KB. */
const SOURCE_CHARS = 1500

/** Elements that end a line of the rendered text. */
const LINE_ENDS = new Set([
  'p',
  'br',
  'hr',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'li',
  'blockquote',
  'pre',
  'tr',
])

function collect(nodes: MdNode[], out: string[]): void {
  for (const node of nodes) {
    if (typeof node === 'string') {
      out.push(node)
      continue
    }
    collect(node.children, out)
    if (LINE_ENDS.has(node.tag)) out.push('\n')
  }
}

/** The first lines of a normal note as plain text, without its markup. */
export function notePreview(body: string, maxLines = 3): string[] {
  const out: string[] = []
  collect(parseMarkdown(body.slice(0, SOURCE_CHARS)), out)
  return out
    .join('')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '')
    .slice(0, maxLines)
}

const CACHE_MAX = 500
/** By `id:bodyRev`; the body is the one the text was read from, kept as the same string the store holds. */
const plainCache = new Map<string, { body: string; text: string }>()

/** Forgets every remembered text: the notes were wiped here, or the account left. */
export function clearPlainTextCache(): void {
  plainCache.clear()
}

export function plainTextCacheSize(): number {
  return plainCache.size
}

/**
 * The whole text of a normal note as it reads, without its markup: what a search
 * looks in. Remembered per note and revision, so typing in the search box parses each
 * note once. A body that differs from the remembered one is read again: the
 * store shows a save before its revision is known.
 */
export function notePlainText(note: Pick<Note, 'id' | 'bodyRev' | 'body'>): string {
  const key = `${note.id}:${note.bodyRev}`
  const known = plainCache.get(key)
  if (known?.body === note.body) return known.text
  const out: string[] = []
  collect(parseMarkdown(note.body), out)
  const text = out.join('')
  if (plainCache.size >= CACHE_MAX) plainCache.clear()
  plainCache.set(key, { body: note.body, text })
  return text
}
