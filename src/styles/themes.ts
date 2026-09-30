// Theme options. Color values live in tokens.css ([data-theme] / [data-accent]);
// these lists drive the Settings picker and validation.

/** Base modes: a light/dark/system base whose primary comes from the accent picker. */
export type ThemeMode = 'light' | 'dark' | 'system'
export const BASE_MODES: ThemeMode[] = ['light', 'dark', 'system']

/** Full named color schemes (self-contained palettes; accent does not apply). */
export const NAMED_THEMES = [
  'catppuccin-latte',
  'catppuccin-mocha',
  'nord',
  'dracula',
  'rose-pine',
  'gruvbox-dark',
  'tokyo-night',
  'solarized-light',
  'arc-dark',
  'alabaster',
] as const
export type NamedTheme = (typeof NAMED_THEMES)[number]

export type Theme = ThemeMode | NamedTheme

/** Display names for named themes (proper nouns — not translated). */
export const THEME_LABELS: Record<NamedTheme, string> = {
  'catppuccin-latte': 'Catppuccin Latte',
  'catppuccin-mocha': 'Catppuccin Mocha',
  nord: 'Nord',
  dracula: 'Dracula',
  'rose-pine': 'Rosé Pine',
  'gruvbox-dark': 'Gruvbox Dark',
  'tokyo-night': 'Tokyo Night',
  'solarized-light': 'Solarized Light',
  'arc-dark': 'Arc Dark',
  alabaster: 'Alabaster',
}

/** Accent presets (values in tokens.css). 'custom' uses a free color. Base modes only. */
export const ACCENTS = ['blue', 'indigo', 'teal', 'green', 'orange', 'pink'] as const
export type Accent = (typeof ACCENTS)[number] | 'custom'

export function isBaseMode(v: unknown): v is ThemeMode {
  return v === 'light' || v === 'dark' || v === 'system'
}
export function isTheme(v: unknown): v is Theme {
  return isBaseMode(v) || (NAMED_THEMES as readonly string[]).includes(v as string)
}
export function isAccent(v: unknown): v is Accent {
  return v === 'custom' || (typeof v === 'string' && (ACCENTS as readonly string[]).includes(v))
}
