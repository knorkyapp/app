// @vitest-environment node
import { describe, it, expect, vi } from 'vitest'
import { useLoadedOpen } from './useLoadedOpen'

/** A load that finishes when the test says so. */
function deferredLoads() {
  const pending: (() => void)[] = []
  const load = () => new Promise<void>((resolve) => pending.push(resolve))
  return { load, finish: (i: number) => pending[i]() }
}

describe('useLoadedOpen', () => {
  it('opens once what it shows is loaded', async () => {
    const { load, finish } = deferredLoads()
    const { open, setOpen } = useLoadedOpen(load)
    const opening = setOpen(true)
    expect(open.value).toBe(false)
    finish(0)
    await opening
    expect(open.value).toBe(true)
  })

  it('does not open again after it closed, for a second click still loading', async () => {
    const { load, finish } = deferredLoads()
    const { open, setOpen } = useLoadedOpen(load)
    const first = setOpen(true)
    const second = setOpen(true) // a second click while the first loads
    finish(0)
    await first
    await setOpen(false) // the user closes it
    finish(1)
    await second
    expect(open.value).toBe(false)
  })

  it('stays shut when closed while still loading', async () => {
    const { load, finish } = deferredLoads()
    const { open, setOpen } = useLoadedOpen(load)
    const opening = setOpen(true)
    await setOpen(false)
    finish(0)
    await opening
    expect(open.value).toBe(false)
  })

  it('still opens when the load fails', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { open, setOpen } = useLoadedOpen(() => Promise.reject(new Error('offline')))
    await setOpen(true)
    expect(open.value).toBe(true)
    warn.mockRestore()
  })
})
