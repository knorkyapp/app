/**
 * A drag from `from` to `to` over `ms` milliseconds (slow by default: no
 * flick), as pointer events. jsdom has no PointerEvent; a MouseEvent of the
 * same name carries the coordinates, the pressed button and the time.
 */
export function drag(
  el: Element,
  from: { x?: number; y?: number },
  to: { x?: number; y?: number },
  ms = 1000,
) {
  const fire = (type: string, at: { x?: number; y?: number }, t: number, buttons: number) => {
    const e = new MouseEvent(type, {
      clientX: at.x ?? 0,
      clientY: at.y ?? 0,
      buttons,
      bubbles: true,
    })
    Object.defineProperty(e, 'timeStamp', { value: t })
    el.dispatchEvent(e)
  }
  fire('pointerdown', from, 0, 1)
  fire('pointermove', to, ms / 2, 1)
  fire('pointerup', to, ms, 0)
}
