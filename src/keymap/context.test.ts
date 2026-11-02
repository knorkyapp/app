import { describe, it, expect, afterEach } from 'vitest'
import { evaluateWhen, readContext } from './context'

const ctx = (over: Partial<{ editing: boolean; modalOpen: boolean }> = {}) => ({
  editing: false,
  modalOpen: false,
  ...over,
})

afterEach(() => {
  document.body.innerHTML = ''
})

describe('evaluateWhen', () => {
  it('is true when no expression is given', () => {
    expect(evaluateWhen(undefined, ctx())).toBe(true)
    expect(evaluateWhen('  ', ctx())).toBe(true)
  })

  it('reads a bare flag', () => {
    expect(evaluateWhen('editing', ctx({ editing: true }))).toBe(true)
    expect(evaluateWhen('editing', ctx())).toBe(false)
  })

  it('negates with !', () => {
    expect(evaluateWhen('!modalOpen', ctx())).toBe(true)
    expect(evaluateWhen('!modalOpen', ctx({ modalOpen: true }))).toBe(false)
  })

  it('ands terms with &&', () => {
    expect(evaluateWhen('editing && !modalOpen', ctx({ editing: true }))).toBe(true)
    expect(evaluateWhen('editing && modalOpen', ctx({ editing: true }))).toBe(false)
  })

  it('is false for an unknown flag rather than throwing', () => {
    expect(evaluateWhen('nonsense', ctx())).toBe(false)
    expect(evaluateWhen('!nonsense', ctx())).toBe(false)
  })
})

describe('readContext', () => {
  it('reports editing while an input has focus', () => {
    document.body.innerHTML = '<input id="x" />'
    document.querySelector<HTMLInputElement>('#x')!.focus()
    expect(readContext(document).editing).toBe(true)
  })

  it('reports editing inside a contenteditable', () => {
    document.body.innerHTML = '<div id="x" contenteditable="true"></div>'
    document.querySelector<HTMLElement>('#x')!.focus()
    expect(readContext(document).editing).toBe(true)
  })

  it('is not editing on a plain button', () => {
    document.body.innerHTML = '<button id="b"></button>'
    document.querySelector<HTMLButtonElement>('#b')!.focus()
    expect(readContext(document).editing).toBe(false)
  })

  it('reports modalOpen for any aria-modal dialog', () => {
    document.body.innerHTML = '<div role="dialog" aria-modal="true"></div>'
    expect(readContext(document).modalOpen).toBe(true)
  })

  it('reports modalOpen for a confirmation (an aria-modal alert dialog)', () => {
    document.body.innerHTML = '<div role="alertdialog" aria-modal="true"></div>'
    expect(readContext(document).modalOpen).toBe(true)
  })

  it('is not modalOpen with no dialog mounted', () => {
    expect(readContext(document).modalOpen).toBe(false)
  })
})
