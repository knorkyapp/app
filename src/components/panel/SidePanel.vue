<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ArrowLeft, Maximize2, X } from '@lucide/vue'
import { isTauri } from '@/storage'
import { providePanelBack } from '@/panels/panelBack'
import { resolvePanel } from '@/panels/registry'
import { SIDEBAR_COLLAPSED_WIDTH, useSettingsStore } from '@/stores/settings'
import { useResizeHandle } from '@/composables/useResizeHandle'
import BaseButton from '@/components/ui/BaseButton.vue'

const MIN_WIDTH = 280
// Mirrors RightBar.vue's rail width — a sibling of the panel, not a
// descendant, so its space has to be subtracted by hand rather than measured
// off a shared ancestor. The sidebar's width comes from the settings store.
const RAIL_WIDTH = 48
// keeps the content column from being squeezed to something unusable once the
// sidebar and rail are accounted for
const CONTENT_MIN_WIDTH = 320

const route = useRoute()
const router = useRouter()
const settings = useSettingsStore()

// Content one level deep publishes its way back here; the header is where it
// belongs, beside the title rather than inside the scrolling content.
const back = providePanelBack()

const def = computed(() => {
  const found = resolvePanel(route.query.panel)
  if (!found) return null
  if (found.desktopOnly && !isTauri()) return null
  // never beside its own full-screen page
  if (route.path === found.fullRoute) return null
  return found
})

// window.innerWidth read once at setup would go stale the moment the window is
// resized without an intervening route change or drag, so it is tracked as its
// own reactive ref instead of read directly inside the `width` computed.
const windowWidth = ref(typeof window === 'undefined' ? Infinity : window.innerWidth)
function onResize(): void {
  windowWidth.value = window.innerWidth
}
onMounted(() => window.addEventListener('resize', onResize))
onUnmounted(() => window.removeEventListener('resize', onResize))

// There is no fixed maximum: the panel may be dragged as wide as the window
// allows, and the only ceiling is leaving the content column usable.
const maxWidth = computed(() => {
  const sidebarWidth = settings.sidebarCollapsed ? SIDEBAR_COLLAPSED_WIDTH : settings.sidebarWidth
  const available = windowWidth.value - sidebarWidth - RAIL_WIDTH - CONTENT_MIN_WIDTH
  return Math.max(MIN_WIDTH, available)
})

// Clamping the stored value to what currently fits keeps the drag honest: a
// pointer dragged past the edge would otherwise bank width the panel cannot
// show, and dragging back would do nothing until that phantom width unwound.
function clampWidth(next: number): number {
  return Math.min(maxWidth.value, Math.max(MIN_WIDTH, next))
}

// the panel's handle is on its left edge, so dragging left widens it
const { dragWidth, onPointerDown, onKeydown } = useResizeHandle({
  width: () => width.value,
  clamp: clampWidth,
  commit: (next) => (settings.rightPanelWidth = next),
  direction: -1,
})

const width = computed(() => {
  // a stored width from a wider window still has to fit the current one
  const wanted = dragWidth.value ?? settings.rightPanelWidth
  return Math.round(Math.min(wanted, maxWidth.value))
})

function close(): void {
  void router.replace({ path: route.path, query: { ...route.query, panel: undefined } })
}

function goFullScreen(): void {
  const target = def.value
  if (!target) return
  // Carry the rest of the query across (generically — the panel does not know
  // what its content puts there), so state like the open issue survives the
  // jump. `panel` itself is dropped: the full route is the panel.
  //
  // The return address is `panelFrom`, not `from`: panel content owns the rest
  // of the query, and the report legitimately uses `from` for its range start.
  // A shared key would have this overwrite the user's date range with a path.
  void router.push({
    path: target.fullRoute,
    query: { ...route.query, panel: undefined, panelFrom: route.fullPath },
  })
}
</script>

<template>
  <aside v-if="def" class="panel" data-test="side-panel" :style="{ width: `${width}px` }">
    <!-- eslint-disable-next-line vuejs-accessibility/no-static-element-interactions -- a focusable separator: the arrow keys resize it (onKeydown); the pointer is the mouse route -->
    <div
      class="handle"
      data-test="panel-resize"
      role="separator"
      tabindex="0"
      aria-orientation="vertical"
      :aria-label="$t('panel.resize')"
      :aria-valuenow="width"
      :aria-valuemin="MIN_WIDTH"
      :aria-valuemax="maxWidth"
      @pointerdown="onPointerDown"
      @keydown="onKeydown"
    />
    <div class="panel-well">
      <header class="panel-head">
        <BaseButton
          v-if="back"
          variant="plain"
          class="icon"
          data-test="panel-back"
          :title="back.label"
          :aria-label="back.label"
          @click="back.go()"
        >
          <ArrowLeft :size="14" />
        </BaseButton>
        <span class="panel-title">{{ $t(def.titleKey) }}</span>
        <BaseButton
          variant="plain"
          class="icon"
          data-test="panel-full"
          :title="$t('panel.fullScreen')"
          :aria-label="$t('panel.fullScreen')"
          @click="goFullScreen"
        >
          <Maximize2 :size="14" />
        </BaseButton>
        <BaseButton
          variant="plain"
          class="icon"
          data-test="panel-close"
          :title="$t('panel.close')"
          :aria-label="$t('panel.close')"
          @click="close"
        >
          <X :size="14" />
        </BaseButton>
      </header>

      <div class="panel-scroll stack">
        <component :is="def.component" />
      </div>
    </div>
  </aside>
</template>

<style scoped>
/* Outer box: sizing, spacing and the positioning context for the resize handle.
   It deliberately does NOT clip — `overflow: hidden` lives on .panel-well below,
   because clipping here would swallow the handle, which has to reach outside
   this box to sit on the seam. */
.panel {
  position: relative;
  display: flex;
  min-height: 0;
  /* Left: the well's own right margin supplies a full --gutter, so pull back by
     half to tighten that seam. Right: exactly --gutter, because the rail pulls
     itself that far leftwards to centre its icons across the white band it
     paints — widening this margin leaves a strip the rail does not cover, and
     the icons then sit off-centre by half of it. Top and bottom keep the
     frame's own spacing. */
  margin: var(--gutter) var(--gutter) var(--gutter) calc(-0.5 * var(--gutter));
}
/* its own recessed well, matching .content in App.vue */
.panel-well {
  flex: 1 1 auto;
  min-width: 0;
  display: flex;
  flex-direction: column;
  min-height: 0;
  overflow: hidden;
  background: var(--bg);
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
}
/* Straddles the visible line rather than sitting inside it: `left: 0` on an
   absolutely positioned child resolves against the padding box, so a handle at
   0 starts *inside* the 1px border and the line itself never shows the resize
   cursor. This spans the whole gap left of the border, the border, and a few
   pixels inside, so the cursor changes exactly where the seam looks grabbable. */
.handle {
  position: absolute;
  top: 0;
  bottom: 0;
  left: calc(-0.5 * var(--gutter) - 1px);
  width: calc(0.5 * var(--gutter) + 5px);
  cursor: col-resize;
  touch-action: none;
}
.panel-head {
  display: flex;
  align-items: center;
  gap: var(--space-1);
  padding: var(--space-2) var(--space-2) var(--space-2) var(--space-3);
  border-bottom: 1px solid var(--border);
}
/* the back arrow reclaims the title's own inset, so the header keeps one left
   edge whether or not there is somewhere to go back to */
.panel-head > .icon:first-child {
  margin-left: calc(var(--space-2) * -1);
}
.panel-title {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-weight: 600;
}
.icon {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  padding: 0;
  border: none;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
}
.icon:hover {
  background: var(--surface-hover);
  color: var(--text);
}
.panel-scroll {
  flex: 1;
  min-height: 0;
  overflow: auto;
  /* results arriving must not shift the list sideways when a scrollbar appears
     — same rule as .page-scroll in App.vue, for the same reason. */
  scrollbar-gutter: stable;
  padding: var(--space-3);
}
/* A phone: the panel covers the screen below the title bar instead of
   squeezing in beside the page; there is nothing to resize. The width from
   the drag is an inline style, hence !important. */
@media (max-width: 640px) {
  .panel {
    position: fixed;
    top: calc(50px + var(--gutter));
    bottom: 0;
    left: 0;
    right: 0;
    z-index: 40;
    width: auto !important;
    margin: 0;
    background: var(--surface);
  }
  .panel-well {
    border-radius: 0;
    border-width: 1px 0 0;
  }
  .handle {
    display: none;
  }
}
</style>
