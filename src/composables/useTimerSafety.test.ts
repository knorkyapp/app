import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent } from 'vue'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { useTimerStore } from '@/stores/timer'
import { useTimerSafety } from './useTimerSafety'

const beat = vi.hoisted(() => ({ onBeat: null as null | (() => void | Promise<void>) }))
vi.mock('@/composables/useTimerHeartbeat', () => ({
  useTimerHeartbeat: (_: () => boolean, onBeat: () => void | Promise<void>) => {
    beat.onBeat = onBeat
  },
}))
vi.mock('@/composables/useRemoteTimerDiscovery', () => ({ useRemoteTimerDiscovery: () => {} }))

describe('useTimerSafety', () => {
  beforeEach(() => setActivePinia(createPinia()))
  afterEach(() => vi.restoreAllMocks())

  function start() {
    const persist = vi.spyOn(useTimerStore(), 'persistRunning').mockResolvedValue()
    const wrapper = mount(
      defineComponent({
        setup() {
          useTimerSafety()
          return () => null
        },
      }),
    )
    return { persist, wrapper }
  }

  it('banks running time on each beat', () => {
    const { persist, wrapper } = start()
    beat.onBeat?.()
    expect(persist).toHaveBeenCalledTimes(1)
    wrapper.unmount()
  })

  it('does not touch the database on a beat while a phone tab is hidden', () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (Linux; Android 14)')
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    const { persist, wrapper } = start()
    beat.onBeat?.()
    expect(persist).not.toHaveBeenCalled()
    wrapper.unmount()
  })
})
