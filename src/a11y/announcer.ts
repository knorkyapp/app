import { nextTick, readonly, ref, type Ref } from 'vue'

export type Politeness = 'polite' | 'assertive'

type Announcements = { polite: string; assertive: string }

const state = ref<Announcements>({ polite: '', assertive: '' })

/** What the live regions (`LiveAnnouncer.vue`) say now, one per politeness. */
export const announcements: Readonly<Ref<Announcements>> = readonly(state)

/** Bumped per call, so of two messages sent at once only the later one lands. */
const latest: Record<Politeness, number> = { polite: 0, assertive: 0 }

/**
 * Have a screen reader read `message`: for a change of state people cannot
 * see, such as a timer or a break starting on another device. `assertive`
 * interrupts whatever is being read; keep it for errors.
 *
 * A live region reads a change of its text. The region is cleared first and
 * the message set on the next tick, so the same text announced twice is read
 * twice.
 */
export function announce(message: string, politeness: Politeness = 'polite'): void {
  const token = ++latest[politeness]
  state.value = { ...state.value, [politeness]: '' }
  void nextTick(() => {
    if (latest[politeness] !== token) return
    state.value = { ...state.value, [politeness]: message }
  })
}
