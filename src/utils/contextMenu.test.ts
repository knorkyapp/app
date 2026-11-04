import { describe, it, expect, afterEach } from 'vitest'
import { installContextMenuRule, keepsContextMenu } from './contextMenu'

function element(html: string): Element {
  const host = document.createElement('div')
  host.innerHTML = html
  document.body.append(host)
  return host.querySelector('[data-target]') as Element
}

/** Dispatches a right-click; true when the page blocked the webview's menu. */
function rightClickIsBlocked(target: Element): boolean {
  const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true })
  target.dispatchEvent(event)
  return event.defaultPrevented
}

describe('the right-click menu', () => {
  afterEach(() => {
    document.body.innerHTML = ''
    window.getSelection()?.removeAllRanges()
  })

  it('stays in text fields and on selected text', () => {
    expect(keepsContextMenu(element('<input data-target />'), '')).toBe(true)
    expect(keepsContextMenu(element('<textarea data-target></textarea>'), '')).toBe(true)
    expect(keepsContextMenu(element('<div contenteditable><b data-target>x</b></div>'), '')).toBe(
      true,
    )
    expect(keepsContextMenu(element('<p data-target>x</p>'), 'selected')).toBe(true)
  })

  it('goes everywhere else', () => {
    expect(keepsContextMenu(element('<p data-target>x</p>'), '')).toBe(false)
    expect(keepsContextMenu(null, '')).toBe(false)
  })

  it('is applied to real right-clicks', () => {
    installContextMenuRule()
    expect(rightClickIsBlocked(element('<p data-target>x</p>'))).toBe(true)
    expect(rightClickIsBlocked(element('<input data-target />'))).toBe(false)
  })
})
