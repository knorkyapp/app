/**
 * The webview's right-click menu offers Back and Reload, which make no sense
 * in the desktop app. It stays where it is useful: copy and paste in a text
 * field, and copy on selected text.
 */
export function keepsContextMenu(target: EventTarget | null, selectedText: string): boolean {
  if (selectedText.length > 0) return true
  return target instanceof Element && target.closest('input, textarea, [contenteditable]') !== null
}

export function installContextMenuRule(): void {
  window.addEventListener('contextmenu', (event) => {
    const selected = window.getSelection()?.toString() ?? ''
    if (!keepsContextMenu(event.target, selected)) event.preventDefault()
  })
}
