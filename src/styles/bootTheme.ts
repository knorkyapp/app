// A copy of the theme in localStorage, for src/styles/boot-theme.js to put on
// <html> before the page is drawn. The settings stay where they are (a file on
// the desktop); this copy only spares the light theme's flash at start.

/** Read by boot-theme.js, which cannot import it: keep the two the same. */
export const BOOT_THEME_KEY = 'boot-theme'

export interface BootTheme {
  /** The chosen theme; 'system' is resolved at start, as the OS is then. */
  theme: string
  /** The accent preset, for a base mode only. */
  accent: string | null
  /** A custom accent's color, for a base mode only. */
  primary: string | null
}

export function saveBootTheme(boot: BootTheme): void {
  try {
    localStorage.setItem(BOOT_THEME_KEY, JSON.stringify(boot))
  } catch {
    // no storage (a private window): the page starts light, as before
  }
}
