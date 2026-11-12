import { describe, it, expect, vi, beforeEach } from 'vitest'
import { defineComponent } from 'vue'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'

const invoke = vi.fn(async (...args: unknown[]) => void args)
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...a: unknown[]) => invoke(...a) }))
const handlers = new Map<string, () => void>()
vi.mock('@tauri-apps/api/event', () => ({
  listen: async (name: string, handler: () => void) => {
    handlers.set(name, handler)
    return () => handlers.delete(name)
  },
}))
vi.mock('@/storage', () => ({ isTauri: () => true }))
vi.mock('@/utils/runningBadge', () => ({
  renderBadge: () => ({ rgba: [1, 2, 3, 4], size: 1 }),
}))

import { useTimerStore } from '@/stores/timer'
import { useTrayIndicator, TASKBAR_BUTTON_CREATED } from './useTrayIndicator'

const Host = defineComponent({
  setup() {
    useTrayIndicator()
    return () => null
  },
})

const overlayCalls = () => invoke.mock.calls.filter((c) => c[0] === 'set_overlay_badge')

describe('useTrayIndicator', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    invoke.mockClear()
    handlers.clear()
  })

  it('puts the running badge back when Windows recreates the taskbar button', async () => {
    const timer = useTimerStore()
    timer.runningEntries = [{ id: 'e1' } as never]
    mount(Host)
    await vi.waitFor(() =>
      expect(overlayCalls().at(-1)).toEqual(['set_overlay_badge', { rgba: [1, 2, 3, 4], size: 1 }]),
    )
    await vi.waitFor(() => expect(handlers.has(TASKBAR_BUTTON_CREATED)).toBe(true))
    invoke.mockClear()
    // the window was hidden to the tray and shown again: the button is new
    handlers.get(TASKBAR_BUTTON_CREATED)!()
    await vi.waitFor(() =>
      expect(overlayCalls()).toEqual([['set_overlay_badge', { rgba: [1, 2, 3, 4], size: 1 }]]),
    )
  })
})
