// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { fitEditor } from './editorFit'

// 16px lines, 4px total padding, 2px total border — the rename editor's shape.
const base = { lineHeight: 16, paddingY: 4, borderY: 2, maxLines: 6 }

describe('fitEditor', () => {
  it('keeps a one-line title at one line and asks for no extra row height', () => {
    const fit = fitEditor({ ...base, scrollHeight: 20 })!
    expect(fit).toEqual({ height: 22, grow: 0, clamped: false })
  })

  it('grows by exactly the wrapped lines a long title needs', () => {
    const fit = fitEditor({ ...base, scrollHeight: 52 })! // 3 lines of content
    expect(fit.height).toBe(54)
    expect(fit.grow).toBe(32)
    expect(fit.clamped).toBe(false)
  })

  it('stops growing at maxLines and reports the overflow as clamped', () => {
    const fit = fitEditor({ ...base, scrollHeight: 4 + 16 * 10 })!
    expect(fit.height).toBe(16 * 6 + 6)
    expect(fit.grow).toBe(16 * 5)
    expect(fit.clamped).toBe(true)
  })

  it('never reports less than a single line, however small the measurement', () => {
    const fit = fitEditor({ ...base, scrollHeight: 0 })!
    expect(fit.height).toBe(22)
    expect(fit.grow).toBe(0)
  })

  it('bails on unusable measurements instead of collapsing the row', () => {
    expect(fitEditor({ ...base, lineHeight: NaN, scrollHeight: 40 })).toBeNull()
    expect(fitEditor({ ...base, lineHeight: 0, scrollHeight: 40 })).toBeNull()
    expect(fitEditor({ ...base, scrollHeight: NaN })).toBeNull()
  })
})
