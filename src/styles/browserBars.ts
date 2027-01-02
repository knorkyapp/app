/**
 * Colours what a phone draws around the app like the app's own edges: the
 * status bar above it (`theme-color`), and the bar with Android's three
 * buttons below an installed app. Chrome takes that one from the manifest,
 * hence one manifest per theme (src/pwa/buildFiles.ts); an installed app
 * follows a changed theme only when Chrome next looks, about once a day.
 * Call it once `theme` is on <html>. The desktop page links no manifest.
 */
export function colorBrowserBars(theme: string): void {
  // boot-theme.js does the same at start: keep the two alike
  document.querySelector('link[rel="manifest"]')?.setAttribute('href', `/manifest-${theme}.json`)
  const color = getComputedStyle(document.documentElement).getPropertyValue('--surface').trim()
  if (!color) return
  for (const meta of document.querySelectorAll('meta[name="theme-color"]')) {
    meta.setAttribute('content', color)
  }
}
