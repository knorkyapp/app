export const COLOR_PRESETS = [
  '#3257e8',
  '#1f9d57',
  '#d23b3b',
  '#e8a13c',
  '#8b5cf6',
  '#0ea5e9',
  '#ec4899',
  '#14b8a6',
  '#f59e0b',
  '#6366f1',
] as const

/** Deterministic pick from the preset palette (wraps, handles negatives). */
export function pickPresetColor(n: number): string {
  return COLOR_PRESETS[((n % COLOR_PRESETS.length) + COLOR_PRESETS.length) % COLOR_PRESETS.length]
}

/**
 * Palette offered when naming a tag. Kept apart from COLOR_PRESETS above:
 * that one is cycled through automatically for clients/projects, this one is
 * picked by hand, and both the settings page and the task-side TagPicker have
 * to offer the same swatches for a tag to look the same wherever it was made.
 */
export const TAG_COLOR_PRESETS = [
  '#3257e8',
  '#1f9d57',
  '#d23b3b',
  '#e8a13c',
  '#8b5cf6',
  '#0ea5e9',
  '#ec4899',
  '#64748b',
] as const
