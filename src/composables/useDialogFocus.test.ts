import { describe, it, expect, afterEach } from 'vitest'
import { useDialogFocus } from './useDialogFocus'

// Where the focus goes back to when a dialog closes: what had it as the dialog
// was set up, or — for a menu item or a popup's row, which go with their menu
// or popup — the button that opened that menu or popup.

afterEach(() => {
  document.body.innerHTML = ''
})

function build(html: string) {
  document.body.innerHTML = html
  return (sel: string) => document.querySelector<HTMLElement>(sel)!
}

/** Sets the dialog up with `focused` holding the focus, takes the focus
 *  elsewhere (into the dialog), closes it, and returns where it went. */
function closeOpenedFrom(focused: HTMLElement) {
  focused.focus()
  const { onCloseAutoFocus } = useDialogFocus(() => undefined)
  const inside = document.createElement('button')
  document.body.append(inside)
  inside.focus()
  const event = new Event('close-auto-focus', { cancelable: true })
  onCloseAutoFocus(event)
  expect(event.defaultPrevented).toBe(true)
  inside.remove()
  return document.activeElement
}

describe('useDialogFocus', () => {
  it('gives the focus back to a plain opener', () => {
    const $ = build('<button id="opener">Open</button>')
    expect(closeOpenedFrom($('#opener'))).toBe($('#opener'))
  })

  it('gives it to the menu button when a menu item opened the dialog', () => {
    const $ = build(`
      <button id="trigger" aria-haspopup="menu">Menu</button>
      <div role="menu" aria-labelledby="trigger"><button id="item" role="menuitem">Rename</button></div>`)
    expect(closeOpenedFrom($('#item'))).toBe($('#trigger'))
  })

  it('gives it to the popup button when a row of a popup opened the dialog', () => {
    const $ = build(`
      <button id="trigger" aria-haspopup="dialog">Today</button>
      <div role="dialog" aria-labelledby="trigger"><button id="row">Alpha</button></div>`)
    expect(closeOpenedFrom($('#row'))).toBe($('#trigger'))
  })

  it('keeps a button inside a dialog named by its title as the opener', () => {
    const $ = build(`
      <div role="dialog" aria-labelledby="title">
        <h2 id="title">Settings</h2>
        <button id="inner">Delete</button>
      </div>`)
    expect(closeOpenedFrom($('#inner'))).toBe($('#inner'))
  })

  it('leaves the focus alone when the opener has gone meanwhile', () => {
    const $ = build('<button id="opener">Open</button><button id="other">Other</button>')
    const opener = $('#opener')
    opener.focus()
    const { onCloseAutoFocus } = useDialogFocus(() => undefined)
    $('#other').focus()
    opener.remove()
    onCloseAutoFocus(new Event('close-auto-focus', { cancelable: true }))
    expect(document.activeElement).toBe($('#other'))
  })

  /** Opens from `opener`, which then leaves the page with the focus in the
   *  dialog (a task deleted from its drawer), and closes the dialog. */
  function closeAfterOpenerWent(opener: HTMLElement) {
    opener.focus()
    const { onCloseAutoFocus } = useDialogFocus(() => undefined)
    const dialog = document.createElement('div')
    dialog.setAttribute('role', 'dialog')
    dialog.innerHTML = '<button>Delete</button>'
    document.body.append(dialog)
    dialog.querySelector('button')!.focus()
    opener.remove()
    dialog.remove() // the dialog unmounts: its focus would fall to the body
    onCloseAutoFocus(new Event('close-auto-focus', { cancelable: true }))
    return document.activeElement
  }

  it('gives the focus to the task list stop when the card that opened it has gone', () => {
    const $ = build(`
      <main id="main" tabindex="-1"><ul>
        <li data-task-card tabindex="-1" id="a">A</li>
        <li data-task-card tabindex="0" id="b">B</li>
        <li data-task-card tabindex="-1" id="gone">Gone</li>
      </ul></main>`)
    expect(closeAfterOpenerWent($('#gone'))).toBe($('#b'))
  })

  it('gives the focus to the main area when no card is left to take it', () => {
    const $ = build(`
      <main id="main" tabindex="-1"><ul><li data-task-card tabindex="0" id="gone">Gone</li></ul></main>`)
    expect(closeAfterOpenerWent($('#gone'))).toBe($('#main'))
  })
})
