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
