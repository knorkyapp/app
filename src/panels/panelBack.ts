import { inject, onUnmounted, provide, ref, watchEffect, type InjectionKey, type Ref } from 'vue'

/**
 * A back control, published by panel content and drawn by whatever frames it.
 *
 * Panel content can go one level deep — the Issues panel opens a single issue —
 * and the way back belongs in the header the host already draws, next to the
 * title and the close button. Putting it there rather than inside the content
 * keeps it in one place at the top, above whatever the content scrolls, and
 * costs the content a row it was spending on chrome.
 *
 * The content knows *when* there is a way back and *where* it goes; the host
 * knows what a header looks like. This is the whole contract between them.
 */
export interface PanelBack {
  /** Names the destination — used as the control's tooltip and label. */
  label: string
  go: () => void
}

const KEY: InjectionKey<Ref<PanelBack | null>> = Symbol('panel-back')

/**
 * Called by a host that draws a header around panel content — the side panel,
 * or the full-screen page for the same panel. Render the control when it holds
 * something.
 */
export function providePanelBack(): Ref<PanelBack | null> {
  const back = ref<PanelBack | null>(null)
  provide(KEY, back)
  return back
}

/**
 * Called by panel content. When nothing is hosting it the ref is simply
 * detached, so publishing to it is always safe — content never has to ask
 * where it is being rendered.
 */
export function usePanelBack(): Ref<PanelBack | null> {
  return inject(KEY, null) ?? ref<PanelBack | null>(null)
}

/**
 * Publishes `entry` while the content is mounted, and takes it back down on
 * unmount, so a closed panel leaves no way back in its host header.
 */
export function usePanelBackWhile(entry: () => PanelBack | null): void {
  const back = usePanelBack()
  watchEffect(() => {
    back.value = entry()
  })
  onUnmounted(() => {
    back.value = null
  })
}
