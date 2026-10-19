import { isTauri } from '@/storage'

/**
 * Open a URL outside the app.
 *
 * A plain `<a target="_blank">` does nothing at all in the desktop webview:
 * Tauri blocks new windows, so the click is swallowed and the link reads as
 * broken. Only Rust can hand a URL to the system browser, which is what the
 * opener plugin is for. On the web the browser already does this itself.
 *
 * What may be opened is enforced where it can be — the `opener:allow-open-url`
 * scope in src-tauri/capabilities/default.json, which lists the hosts the app
 * links to. The plugin is imported lazily so the browser build never pulls it in.
 */
export async function openExternal(url: string): Promise<void> {
  if (!isTauri()) {
    // `noreferrer` also implies `noopener`, so the new tab cannot reach back
    // into this window through `window.opener`.
    window.open(url, '_blank', 'noreferrer')
    return
  }
  const { openUrl } = await import('@tauri-apps/plugin-opener')
  await openUrl(url)
}

/** Size of a window opened by {@link openExternalWindow}: a phone-like page. */
const WINDOW_FEATURES = 'popup,width=480,height=760,noreferrer'

/**
 * Open a URL in a window of its own, for a page the user finishes and closes,
 * such as the login server's profile page. That page has no way back to the
 * app; closing its window leaves the app where it was.
 *
 * `name` reuses that window on a second click instead of stacking new ones.
 * A phone browser opens it as a tab. The desktop hands it to the system
 * browser, as {@link openExternal} does.
 */
export async function openExternalWindow(url: string, name: string): Promise<void> {
  if (isTauri()) return openExternal(url)
  window.open(url, name, WINDOW_FEATURES)
}

/**
 * Handle a click that means "open this outside the app".
 *
 * A browser does this itself for an `<a target="_blank">` — on a plain click,
 * a modified click, or the middle button. The desktop webview swallows all
 * three, so there the gesture is carried out by hand instead; anywhere else
 * this steps aside and lets the anchor do its job.
 */
export function openExternalFromEvent(event: MouseEvent, url: string): void {
  if (!isTauri()) return
  event.preventDefault()
  void openExternal(url)
}

/** True for the middle button — the other "open in a new tab" gesture. */
export function isMiddleClick(event: MouseEvent): boolean {
  return event.button === 1
}
