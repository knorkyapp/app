// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { TASK_TITLE_MAX, lineAsTask } from './noteLine'

describe('lineAsTask', () => {
  it('takes the caret line of a checklist without its marks', () => {
    expect(lineAsTask('a\n- [ ] Call **Anna**\nb', 5)).toBe('Call **Anna**')
  })

  it('takes the line the caret ends and the line it starts', () => {
    const text = 'first\nsecond\nthird'
    expect(lineAsTask(text, 0)).toBe('first')
    expect(lineAsTask(text, 5)).toBe('first')
    expect(lineAsTask(text, 6)).toBe('second')
    expect(lineAsTask(text, text.length)).toBe('third')
  })

  it.each([
    ['- item', 'item'],
    ['* item', 'item'],
    ['+ item', 'item'],
    ['1. item', 'item'],
    ['12) item', 'item'],
    ['- [x] done', 'done'],
    ['- [X] done', 'done'],
    ['> quoted', 'quoted'],
    ['>quoted', 'quoted'],
    ['> - [ ] nested', 'nested'],
    ['## Heading', 'Heading'],
    ['###### Deep', 'Deep'],
    ['   - indented', 'indented'],
    ['plain text', 'plain text'],
    ['#hashtag stays', '#hashtag stays'],
    ['1.5 million', '1.5 million'],
  ])('%j becomes %j', (line, title) => {
    expect(lineAsTask(line, 0)).toBe(title)
  })

  it.each(['---', '***', '___', '- - -', '* * *', '- ---', '-----'])(
    'gives nothing for the horizontal rule %j',
    (rule) => {
      expect(lineAsTask(rule, 0)).toBe('')
    },
  )

  it('gives nothing for a line with only marks or blanks', () => {
    expect(lineAsTask('- [ ] ', 3)).toBe('')
    expect(lineAsTask('-', 0)).toBe('')
    expect(lineAsTask('##', 1)).toBe('')
    expect(lineAsTask('a\n\nb', 2)).toBe('')
    expect(lineAsTask('', 0)).toBe('')
    expect(lineAsTask('\nb', 0)).toBe('')
  })

  it('handles a caret outside the text', () => {
    expect(lineAsTask('one', 99)).toBe('one')
    expect(lineAsTask('one', -4)).toBe('one')
  })

  it('handles Windows line ends', () => {
    expect(lineAsTask('a\r\n- b\r\nc', 5)).toBe('b')
  })

  it('cuts a line at the task title limit, never inside a character', () => {
    const long = '😀'.repeat(TASK_TITLE_MAX + 20)
    const title = lineAsTask(long, 0)
    expect([...title]).toHaveLength(TASK_TITLE_MAX)
    expect(title.endsWith('😀')).toBe(true)
  })
})
