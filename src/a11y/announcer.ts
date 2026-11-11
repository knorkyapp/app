import { readonly, ref, type Ref } from 'vue'

export type Politeness = 'polite' | 'assertive'

type Announcements = { polite: string; assertive: string }

/**
 * How long a region stays empty before the message is set (ms). Cleared and
 * refilled within one task, the browser's accessibility tree never sees the
 * empty text, so the same message twice is no change and is not read. A
 * real gap (the Angular CDK LiveAnnouncer's 100 ms) makes it one.
 */
export const ANNOUNCE_DELAY_MS = 100

const state = ref<Announcements>({ polite: '', assertive: '' })

/** What the live regions (`LiveAnnouncer.vue`) say now, one per politeness. */
export const announcements: Readonly<Ref<Announcements>> = readonly(state)

/** Bumped per call, so of two messages sent within the delay only the later one lands. */
const latest: Record<Politeness, number> = { polite: 0, assertive: 0 }

/**
 * Have a screen reader read `message`: for a change of state people cannot
 * see, such as a timer or a break starting on another device. `assertive`
 * interrupts whatever is being read; keep it for errors.
 *
 * A live region reads a change of its text. The region is cleared at once and
 * the message set `ANNOUNCE_DELAY_MS` later, so the same text announced twice
 * is read twice.
 */
export function announce(message: string, politeness: Politeness = 'polite'): void {
  const token = ++latest[politeness]
  state.value = { ...state.value, [politeness]: '' }
  setTimeout(() => {
    if (latest[politeness] !== token) return
    state.value = { ...state.value, [politeness]: message }
  }, ANNOUNCE_DELAY_MS)
}
