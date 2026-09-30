/**
 * Geometry for an auto-growing single-field editor (the in-place task rename).
 *
 * Kept out of the component because it is the part worth testing: the DOM only
 * supplies the measurements, the decision of how tall to be is arithmetic.
 */

export interface EditorMetrics {
  /** The textarea's scrollHeight — content height plus its vertical padding. */
  scrollHeight: number
  /** Resolved line-height in px. */
  lineHeight: number
  /** padding-top + padding-bottom, in px. */
  paddingY: number
  /** border-top + border-bottom, in px (the editor is border-box). */
  borderY: number
  /** Beyond this many lines the editor scrolls instead of growing further. */
  maxLines: number
}

export interface EditorFit {
  /** Height to set on the editor, in px. */
  height: number
  /** Extra height the row needs beyond its one-line size, in px. */
  grow: number
  /** True when the text needs more lines than it is allowed to show. */
  clamped: boolean
}

/**
 * Returns null when the measurements aren't usable (an unlaid-out element
 * reports `line-height: normal`, i.e. NaN) — the caller then leaves the
 * current geometry alone rather than collapsing the row to nothing.
 */
export function fitEditor(m: EditorMetrics): EditorFit | null {
  if (!(m.lineHeight > 0) || !Number.isFinite(m.scrollHeight)) return null

  const cap = Math.max(1, Math.floor(m.maxLines))
  const needed = Math.max(1, Math.round((m.scrollHeight - m.paddingY) / m.lineHeight))
  const lines = Math.min(needed, cap)

  return {
    height: lines * m.lineHeight + m.paddingY + m.borderY,
    grow: (lines - 1) * m.lineHeight,
    clamped: needed > lines,
  }
}
