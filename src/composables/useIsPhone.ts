import { readonly, ref, type Ref } from 'vue'

/**
 * The widest screen that gets the phone layout: the sidebar as a slide-in
 * panel, compact type and spacing. `src/styles/phone.css` and the components'
 * `@media (max-width: 640px)` rules use the same figure — CSS cannot read this
 * constant, so change them together.
 */
export const PHONE_MAX_WIDTH = 640

const QUERY = `(max-width: ${PHONE_MAX_WIDTH}px)`

let isPhone: Ref<boolean> | null = null

/** Whether the phone layout applies right now. One listener, shared by every caller. */
export function useIsPhone(): Readonly<Ref<boolean>> {
  if (isPhone) return readonly(isPhone)
  const media = typeof window.matchMedia === 'function' ? window.matchMedia(QUERY) : null
  const state = ref(media?.matches ?? false)
  media?.addEventListener('change', (e) => (state.value = e.matches))
  isPhone = state
  return readonly(state)
}

/** Test-only: forget the shared state, so the next call reads matchMedia again. */
export function __resetIsPhone(): void {
  isPhone = null
}
