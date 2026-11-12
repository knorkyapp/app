// @vitest-environment node
import { describe, it, expect } from 'vitest'
import {
  BULLET,
  NUMBER,
  QUOTE,
  TASK,
  continueList,
  insertLink,
  toggleLinePrefix,
  toggleWrap,
  type MdSelection,
} from './markdownEdit'

/**
 * `a «b» c` — the guillemets mark the selection, so each case reads as what you
 * would see on screen. Square brackets would have been the obvious choice and
 * are exactly wrong here: half of what these functions write is links and
 * checkboxes.
 */
function sel(marked: string): MdSelection {
  const start = marked.indexOf('«')
  const end = marked.indexOf('»') - 1
  return { text: marked.replace(/[«»]/g, ''), start, end }
}

/** The inverse, so an expectation shows both the text and where the caret went. */
function show(result: MdSelection): string {
  const { text, start, end } = result
  return `${text.slice(0, start)}«${text.slice(start, end)}»${text.slice(end)}`
}

describe('toggleWrap', () => {
  it('wraps the selection', () => {
    expect(show(toggleWrap(sel('say «hello» there'), '**'))).toBe('say **«hello»** there')
  })

  it('unwraps when the markers sit just outside the selection', () => {
    // what you get by double-clicking a word that is already bold
    expect(show(toggleWrap(sel('say **«hello»** there'), '**'))).toBe('say «hello» there')
  })

  it('unwraps when the markers are inside the selection', () => {
    expect(show(toggleWrap(sel('say «**hello**» there'), '**'))).toBe('say «hello» there')
  })

  it('inserts an empty pair and puts the caret between them', () => {
    expect(show(toggleWrap(sel('say «»there'), '`'))).toBe('say `«»`there')
  })

  it('does not read past the start of the text looking for a marker', () => {
    expect(show(toggleWrap(sel('«a»'), '**'))).toBe('**«a»**')
  })

  it('wraps rather than unwraps when only one side carries the marker', () => {
    expect(show(toggleWrap(sel('«*a»'), '*'))).toBe('*«*a»*')
  })
})

describe('toggleLinePrefix', () => {
  it('adds a bullet and moves the caret past it', () => {
    expect(show(toggleLinePrefix(sel('a«»'), BULLET))).toBe('- a«»')
  })

  it('prefixes every line the selection touches', () => {
    expect(show(toggleLinePrefix(sel('«a\nb»'), BULLET))).toBe('- «a\n- b»')
  })

  it('takes the prefix off again when every line has one', () => {
    expect(show(toggleLinePrefix(sel('- «a\n- b»'), BULLET))).toBe('«a\nb»')
  })

  it('adds to all lines when only some carry the prefix', () => {
    expect(show(toggleLinePrefix(sel('«- a\nb»'), BULLET))).toBe('«- a\n- b»')
  })

  it('replaces one list marker with another rather than nesting', () => {
    expect(show(toggleLinePrefix(sel('- a«»'), TASK))).toBe('- [ ] a«»')
    expect(show(toggleLinePrefix(sel('1. a«»'), BULLET))).toBe('- a«»')
  })

  it('quotes a list instead of replacing it — "> - item" is worth writing', () => {
    expect(show(toggleLinePrefix(sel('- a«»'), QUOTE))).toBe('> - a«»')
  })

  it('numbers every item 1., since the renderer counts them', () => {
    expect(show(toggleLinePrefix(sel('«a\nb»'), NUMBER))).toBe('1. «a\n1. b»')
    // and takes them off again whatever they were numbered
    expect(show(toggleLinePrefix(sel('«1. a\n2. b»'), NUMBER))).toBe('«a\nb»')
  })

  it('leaves blank lines alone inside a block that has content', () => {
    expect(show(toggleLinePrefix(sel('«a\n\nb»'), BULLET))).toBe('- «a\n\n- b»')
  })

  it('still marks an empty line, so there is something to type after', () => {
    expect(show(toggleLinePrefix(sel('«»'), BULLET))).toBe('- «»')
  })

  it('only touches the lines the selection reaches', () => {
    expect(show(toggleLinePrefix(sel('keep\n«a»\nkeep'), BULLET))).toBe('keep\n- «a»\nkeep')
  })

  it('keeps a caret that sat inside a removed prefix on its own line', () => {
    // the caret was between the "-" and the "a"; the prefix it sat in is gone
    expect(show(toggleLinePrefix(sel('- «»a'), BULLET))).toBe('«»a')
  })
})

describe('insertLink', () => {
  it('keeps the selection as the label and waits for a target', () => {
    expect(show(insertLink(sel('see «docs» now')))).toBe('see [docs](«») now')
  })

  it('keeps a selected URL as the target and waits for a label', () => {
    expect(show(insertLink(sel('«https://a.example»')))).toBe('[«»](https://a.example)')
  })

  it('starts in the label when nothing is selected', () => {
    expect(show(insertLink(sel('«»')))).toBe('[«»]()')
  })
})

describe('continueList', () => {
  it('repeats a bullet on the next line', () => {
    expect(show(continueList(sel('- a«»'))!)).toBe('- a\n- «»')
  })

  it('increments an ordered marker', () => {
    expect(show(continueList(sel('1. a«»'))!)).toBe('1. a\n2. «»')
  })

  it('carries the indent', () => {
    expect(show(continueList(sel('  - a«»'))!)).toBe('  - a\n  - «»')
  })

  it('starts the next checklist item unchecked', () => {
    expect(show(continueList(sel('- [x] a«»'))!)).toBe('- [x] a\n- [ ] «»')
  })

  it('ends the list when the item is empty', () => {
    expect(show(continueList(sel('- a\n- «»'))!)).toBe('- a\n«»')
  })

  it('leaves Enter alone outside a list', () => {
    expect(continueList(sel('plain text«»'))).toBeNull()
  })

  it('leaves Enter alone when there is a selection to replace', () => {
    expect(continueList(sel('- «ab»'))).toBeNull()
  })

  it('splits the item rather than ending it when text waits after the caret', () => {
    expect(show(continueList(sel('- «»a'))!)).toBe('- \n- «»a')
  })
})
