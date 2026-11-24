import { flushPromises, type DOMWrapper } from '@vue/test-utils'

/** What `find` and `get` both return. */
type Found = Omit<DOMWrapper<Element>, 'exists'>
import { expect } from 'vitest'

/** Whether a BaseSwitch is on, as a screen reader hears it. */
export function isOn(sw: Found): boolean {
  expect(sw.attributes('role')).toBe('switch')
  return sw.attributes('aria-checked') === 'true'
}

/** Whether a BaseSwitch can be used. */
export function isDisabled(sw: Found): boolean {
  return sw.attributes('disabled') !== undefined
}

/** Clicks a BaseSwitch, as a person would, if it is not already `on`. */
export async function setSwitch(sw: Found, on: boolean): Promise<void> {
  if (isOn(sw) !== on) await sw.trigger('click')
  await flushPromises()
}
