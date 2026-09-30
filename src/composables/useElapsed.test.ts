import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { defineComponent, type PropType } from 'vue'
import { mount } from '@vue/test-utils'
import { useElapsed } from './useElapsed'

const Host = defineComponent({
  props: {
    start: { type: Number as PropType<number | null>, default: null },
  },
  setup(props) {
    const { elapsedMs } = useElapsed(() => props.start)
    return { elapsedMs }
  },
  template: `<div>{{ elapsedMs }}</div>`,
})

describe('useElapsed', () => {
  // Anchor the fake clock at 10_000 so getTimeToNextFrame() is always 16ms (deterministic).
  beforeEach(() => {
    vi.useFakeTimers({ now: 10_000 })
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('reports 0 when there is no start time', () => {
    const wrapper = mount(Host, { props: { start: null } })
    expect(wrapper.vm.elapsedMs).toBe(0)
    wrapper.unmount()
  })

  it('tracks elapsed from the authoritative start as time advances', async () => {
    const wrapper = mount(Host, { props: { start: 10_000 } })
    expect(wrapper.vm.elapsedMs).toBe(0)
    // setSystemTime shifts the pending rAF's callAt by the same delta.
    // rAF was at 10_016; setSystemTime(12_984) shifts it to 12_984+16=13_000.
    // advanceTimersByTimeAsync(16) ticks [12_984, 13_000]: rAF fires at Date.now()=13_000.
    vi.setSystemTime(12_984)
    await vi.advanceTimersByTimeAsync(16)
    expect(wrapper.vm.elapsedMs).toBe(3_000)
    wrapper.unmount()
  })

  it('stops and zeroes when the start becomes null', async () => {
    const wrapper = mount(Host, { props: { start: 10_000 } })
    // rAF was at 10_016; setSystemTime(11_984) shifts it to 11_984+16=12_000.
    // advanceTimersByTimeAsync(16) ticks [11_984, 12_000]: rAF fires at Date.now()=12_000.
    vi.setSystemTime(11_984)
    await vi.advanceTimersByTimeAsync(16)
    expect(wrapper.vm.elapsedMs).toBe(2_000)
    await wrapper.setProps({ start: null })
    expect(wrapper.vm.elapsedMs).toBe(0)
    wrapper.unmount()
  })
})
