/**
 * The text transforms behind the description editor's toolbar and shortcuts.
 *
 * Every function takes a selection — a textarea's whole value plus its caret —
 * and returns a new one, so nothing here touches the DOM and each command can
 * be tested as a plain string in, string out. The component's only job is to
 * read the selection off the element, apply one of these, and write the caret
 * back.
 *
 * The counterpart to utils/markdown.ts: that one reads markdown, this one
 * writes it.
 */

/** A textarea's content together with its selection, in that content's indices. */
export interface MdSelection {
  text: string
  start: number
  end: number
}

/** A marker that sits at the head of a line — a bullet, a number, a quote. */
export interface LinePrefix {
  /** what a line without one gets */
  insert: string
  /** what counts as already carrying this prefix, anchored at the line start */
  match: RegExp
  /**
   * List markers are mutually exclusive: turning a bullet into a checklist item
   * replaces the `-` rather than nesting under it. A quote is not, since
   * `> - item` is a quoted list and worth being able to write.
   */
  list?: boolean
}

export const BULLET: LinePrefix = { insert: '- ', match: /^[-*+] /, list: true }
/**
 * Every item is written `1.` — CommonMark numbers an ordered list from its
 * first marker and the browser draws the rest, so renumbering on every edit
 * would be work the reader never sees.
 */
export const NUMBER: LinePrefix = { insert: '1. ', match: /^\d+[.)] /, list: true }
export const TASK: LinePrefix = { insert: '- [ ] ', match: /^[-*+] \[[ xX]\] /, list: true }
export const QUOTE: LinePrefix = { insert: '> ', match: /^> ?/ }

/** Checklist first: its marker starts with a bullet's, so bullet would win. */
const LIST_PREFIXES = [TASK, BULLET, NUMBER] as const

function stripListMarker(line: string): string {
  for (const prefix of LIST_PREFIXES) {
    const found = prefix.match.exec(line)
    if (found) return line.slice(found[0].length)
  }
  return line
}

/**
 * Wrap the selection in `marker`, or take the marker off if it is already
 * there — on either side of the selection ("**|bold|**", what you get by
 * double-clicking a word that is already bold) or inside it ("|**bold**|").
 */
export function toggleWrap(sel: MdSelection, marker: string): MdSelection {
  const { text, start, end } = sel
  const width = marker.length

  if (
    start >= width &&
    text.slice(start - width, start) === marker &&
    text.slice(end, end + width) === marker
  ) {
    return {
      text: text.slice(0, start - width) + text.slice(start, end) + text.slice(end + width),
      start: start - width,
      end: end - width,
    }
  }

  const inner = text.slice(start, end)
  if (inner.length >= width * 2 && inner.startsWith(marker) && inner.endsWith(marker)) {
    return {
      text: text.slice(0, start) + inner.slice(width, -width) + text.slice(end),
      start,
      end: end - width * 2,
    }
  }

  return {
    text: text.slice(0, start) + marker + inner + marker + text.slice(end),
    start: start + width,
    end: end + width,
  }
}

/** One rewritten line, in both the old and the new coordinate system. */
interface LineEdit {
  from: number
  to: number
  newFrom: number
  delta: number
}

/**
 * Where a caret lands once the block has been rewritten. Positions after a line
 * move by that line's delta; a caret that sat inside a prefix we just removed
 * would move before its own line, so it stops at the line start instead.
 */
function moveCaret(caret: number, edits: readonly LineEdit[]): number {
  let moved = caret
  for (const edit of edits) {
    if (caret < edit.from) break
    moved += edit.delta
    if (caret <= edit.to) return Math.max(moved, edit.newFrom)
  }
  return moved
}

/**
 * Add `prefix` to every line the selection touches, or take it off all of them
 * if they all already have it. Blank lines are left alone unless the whole
 * block is blank — an empty document should still give you a marker to type
 * after.
 */
export function toggleLinePrefix(sel: MdSelection, prefix: LinePrefix): MdSelection {
  const { text, start, end } = sel
  const from = text.lastIndexOf('\n', start - 1) + 1
  const nextBreak = text.indexOf('\n', end)
  const to = nextBreak === -1 ? text.length : nextBreak
  const lines = text.slice(from, to).split('\n')

  const hasContent = lines.some((line) => line.trim() !== '')
  const targeted = (line: string) => !hasContent || line.trim() !== ''
  const removing = lines.every((line) => !targeted(line) || prefix.match.test(line))

  const edits: LineEdit[] = []
  let cursor = from
  let newCursor = from

  const next = lines.map((line) => {
    let changed = line
    if (targeted(line)) {
      if (removing) {
        const found = prefix.match.exec(line)
        changed = found ? line.slice(found[0].length) : line
      } else {
        changed = prefix.insert + (prefix.list ? stripListMarker(line) : line)
      }
    }
    edits.push({
      from: cursor,
      to: cursor + line.length,
      newFrom: newCursor,
      delta: changed.length - line.length,
    })
    cursor += line.length + 1 // + the newline that split() ate
    newCursor += changed.length + 1
    return changed
  })

  return {
    text: text.slice(0, from) + next.join('\n') + text.slice(to),
    start: moveCaret(start, edits),
    end: moveCaret(end, edits),
  }
}

const URL_LIKE = /^(?:https?:\/\/|mailto:)\S+$/i

/**
 * Turn the selection into a link and put the caret in the half still to be
 * filled in: a selected URL becomes the target and leaves the label empty,
 * anything else becomes the label and leaves the target empty. With nothing
 * selected both halves are empty, so the caret starts at the left one.
 */
export function insertLink(sel: MdSelection): MdSelection {
  const { text, start, end } = sel
  const inner = text.slice(start, end)
  const isUrl = URL_LIKE.test(inner)
  const snippet = isUrl ? `[](${inner})` : `[${inner}]()`
  const caret = isUrl || !inner ? start + 1 : start + inner.length + 3
  return {
    text: text.slice(0, start) + snippet + text.slice(end),
    start: caret,
    end: caret,
  }
}

const LIST_ITEM = /^(\s*)(?:([-*+]) (\[[ xX]\] )?|(\d+)[.)] )/

/**
 * What Enter should do inside a list: repeat the marker on the next line, or —
 * pressed on an item with nothing in it — clear the marker and end the list.
 * Returns null when the caret is not in a list, leaving Enter to the browser.
 */
export function continueList(sel: MdSelection): MdSelection | null {
  const { text, start, end } = sel
  if (start !== end) return null

  const from = text.lastIndexOf('\n', start - 1) + 1
  const head = text.slice(from, start)
  const found = LIST_ITEM.exec(head)
  if (!found) return null

  const [marker, indent, bullet, checkbox, ordinal] = found

  // an empty item: nothing typed after the marker, and nothing waiting after
  // the caret either
  const lineEnd = text.indexOf('\n', start)
  const tail = text.slice(start, lineEnd === -1 ? undefined : lineEnd)
  if (head.length === marker.length && tail.trim() === '') {
    return { text: text.slice(0, from) + text.slice(start), start: from, end: from }
  }

  // a new item is always unchecked, however the one above it was left
  const nextMarker = ordinal
    ? `${indent}${Number(ordinal) + 1}. `
    : `${indent}${bullet} ${checkbox ? '[ ] ' : ''}`
  const caret = start + 1 + nextMarker.length
  return {
    text: `${text.slice(0, start)}\n${nextMarker}${text.slice(start)}`,
    start: caret,
    end: caret,
  }
}
