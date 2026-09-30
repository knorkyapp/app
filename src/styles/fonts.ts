// Font options for the app UI. The chosen stack is applied to --font
// (see settings store applyFont); the default is Iosevka.

export const FONTS = ['iosevka', 'fira-code', 'system-sans', 'system-mono'] as const
export type FontChoice = (typeof FONTS)[number]

/** Display names (proper nouns — not translated). */
export const FONT_LABELS: Record<FontChoice, string> = {
  iosevka: 'Iosevka',
  'fira-code': 'Fira Code',
  'system-sans': 'System (Sans)',
  'system-mono': 'System Mono',
}

const MONO_FALLBACK = `ui-monospace, 'Cascadia Code', 'SFMono-Regular', Menlo, Consolas, monospace`

/** Concrete font-family stacks assigned to --font. */
export const FONT_STACKS: Record<FontChoice, string> = {
  iosevka: `'Iosevka', ${MONO_FALLBACK}`,
  'fira-code': `'Fira Code', ${MONO_FALLBACK}`,
  'system-sans': `system-ui, -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif`,
  'system-mono': MONO_FALLBACK,
}

export const DEFAULT_FONT: FontChoice = 'iosevka'

export function isFont(v: unknown): v is FontChoice {
  return typeof v === 'string' && (FONTS as readonly string[]).includes(v)
}
