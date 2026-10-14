import { describe, it, expect, vi } from 'vitest'
import { startTabHandover, type TabEnvironment, type TabSync } from './tabHandover'

/** Two or more tabs on one channel, each with its own visibility. */
function browser() {
  const tabs: Array<{ listeners: Array<(e: MessageEvent) => void> }> = []
  function tab(visibility: DocumentVisibilityState) {
    const self = { listeners: [] as Array<(e: MessageEvent) => void> }
    tabs.push(self)
    let onVisibility: (() => void) | null = null
    const doc = {
      visibilityState: visibility,
      addEventListener: (_: string, fn: () => void) => (onVisibility = fn),
      removeEventListener: () => (onVisibility = null),
    }
    const env = {
      document: doc,
      channel: {
        // a BroadcastChannel never delivers to its own sender
        postMessage: (data: unknown) =>
          tabs
            .filter((t) => t !== self)
            .forEach((t) => t.listeners.forEach((l) => l({ data } as MessageEvent))),
        addEventListener: (_: string, fn: (e: MessageEvent) => void) => self.listeners.push(fn),
        close: () => (self.listeners = []),
      },
    } as unknown as TabEnvironment
    const sync: TabSync = { standBy: vi.fn(async () => {}), takeOver: vi.fn(async () => {}) }
    const show = (state: DocumentVisibilityState) => {
      doc.visibilityState = state
      onVisibility?.()
    }
    return { sync, env, show }
  }
  return { tab }
}

describe('the tab hand-over', () => {
  it('a tab opened in view tells the others to stand by, and keeps sync itself', () => {
    const b = browser()
    const first = b.tab('visible')
    startTabHandover(first.sync, first.env)
    const second = b.tab('visible')
    startTabHandover(second.sync, second.env)
    expect(first.sync.standBy).toHaveBeenCalledTimes(1)
    expect(second.sync.standBy).not.toHaveBeenCalled()
  })

  it('a tab opened in the background stands by and takes nothing', () => {
    const b = browser()
    const first = b.tab('visible')
    startTabHandover(first.sync, first.env)
    const background = b.tab('hidden')
    startTabHandover(background.sync, background.env)
    expect(background.sync.standBy).toHaveBeenCalledTimes(1)
    expect(first.sync.standBy).not.toHaveBeenCalled()
  })

  it('a tab coming into view takes over from the one that synced', () => {
    const b = browser()
    const first = b.tab('visible')
    startTabHandover(first.sync, first.env)
    const second = b.tab('hidden')
    startTabHandover(second.sync, second.env)
    first.show('hidden')
    second.show('visible')
    expect(second.sync.takeOver).toHaveBeenCalledTimes(1)
    expect(first.sync.standBy).toHaveBeenCalledTimes(1)
  })

  it('going into the background alone hands nothing over', () => {
    const b = browser()
    const only = b.tab('visible')
    startTabHandover(only.sync, only.env)
    only.show('hidden')
    expect(only.sync.standBy).not.toHaveBeenCalled()
    expect(only.sync.takeOver).not.toHaveBeenCalled()
  })
})
