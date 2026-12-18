/**
 * The line of a note a to-do is made from. Only this one line leaves the note:
 * the rest of the text, and the note's own words, stay where they are.
 */

/** A task's title is at most this many characters (the server's own limit). */
export const TASK_TITLE_MAX = 500

// One mark at the head of a line: a quote, a heading, a checklist item, a
// bullet or a numbered item. A checklist item goes before a bullet, whose
// marker it starts with.
const MARK = /^(?:>\s?|#{1,6}(?:\s+|$)|[-*+]\s+\[[ xX]\](?:\s+|$)|[-*+](?:\s+|$)|\d+[.)](?:\s+|$))/

// A horizontal rule (---, ***, ___, also spaced) is no words.
const RULE = /^([-*_])(?:\s*\1){2,}$/

/**
 * The line the caret is in, without its list, checkbox, quote or heading
 * marks (`> - [ ] Call **Anna**` gives `Call **Anna**`), at most
 * `TASK_TITLE_MAX` characters. Empty for a line of nothing but marks.
 */
export function lineAsTask(text: string, caret: number): string {
  const at = Math.min(Math.max(caret, 0), text.length)
  const start = at === 0 ? 0 : text.lastIndexOf('\n', at - 1) + 1
  const end = text.indexOf('\n', at)
  let line = text.slice(start, end === -1 ? text.length : end).trim()
  while (!RULE.test(line) && MARK.test(line)) line = line.replace(MARK, '').trimStart()
  if (RULE.test(line)) return ''
  return [...line].slice(0, TASK_TITLE_MAX).join('').trim()
}
