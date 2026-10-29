// Font options for the app UI. The chosen stack is applied to --font
// (see settings store applyFont); the default is Iosevka.

/** The fonts every build offers. Iosevka is built in; Fira Code is loaded on first use (fontLoader.ts). */
export const FONTS = ['iosevka', 'fira-code', 'system-sans', 'system-mono'] as const
export type BuiltInFont = (typeof FONTS)[number]

/** A font installed on this computer, by its family name (desktop: Settings lists them). */
export type InstalledFont = `system:${string}`
export type FontChoice = BuiltInFont | InstalledFont

const INSTALLED_PREFIX = 'system:'

/** Display names of the named fonts (proper nouns — not translated). The system choices are in i18n. */
export const FONT_LABELS: Partial<Record<BuiltInFont, string>> = {
  iosevka: 'Iosevka',
  'fira-code': 'Fira Code',
}

const MONO_FALLBACK = `ui-monospace, 'Cascadia Code', 'SFMono-Regular', Menlo, Consolas, monospace`
const SANS_FALLBACK = `system-ui, -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif`

/** Concrete font-family stacks assigned to --font. */
const FONT_STACKS: Record<BuiltInFont, string> = {
  iosevka: `'Iosevka', ${MONO_FALLBACK}`,
  'fira-code': `'Fira Code', ${MONO_FALLBACK}`,
  'system-sans': SANS_FALLBACK,
  'system-mono': MONO_FALLBACK,
}

export const DEFAULT_FONT: FontChoice = 'iosevka'

export function systemFont(name: string): InstalledFont {
  return `${INSTALLED_PREFIX}${name}`
}

/** The family name of an installed font; null for a built-in one. */
export function systemFontName(v: FontChoice): string | null {
  return v.startsWith(INSTALLED_PREFIX) ? v.slice(INSTALLED_PREFIX.length) : null
}

export function fontStack(v: FontChoice): string {
  const name = systemFontName(v)
  if (name === null) return FONT_STACKS[v as BuiltInFont]
  // the name goes inside a CSS string: a quote or backslash in it must not end that string
  return `'${name.replace(/['"\\]/g, '')}', ${SANS_FALLBACK}`
}

export function isFont(v: unknown): v is FontChoice {
  if (typeof v !== 'string') return false
  if (v.startsWith(INSTALLED_PREFIX)) return v.slice(INSTALLED_PREFIX.length).trim() !== ''
  return (FONTS as readonly string[]).includes(v)
}
