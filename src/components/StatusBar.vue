<script setup lang="ts">
import { PanelLeftClose, PanelLeftOpen, History, Check, TriangleAlert } from '@lucide/vue'
import { useUiStore } from '@/stores/ui'
import { useSidebarMode } from '@/composables/useSidebarMode'
import { useBreadcrumbsStore } from '@/stores/breadcrumbs'
import Breadcrumbs from '@/components/Breadcrumbs.vue'
import SyncIndicator from '@/components/SyncIndicator.vue'
import UpdateIndicator from '@/components/UpdateIndicator.vue'
import StatusBarMore from '@/components/StatusBarMore.vue'
import SoundMuteButton from '@/components/SoundMuteButton.vue'
import BaseButton from '@/components/ui/BaseButton.vue'

const ui = useUiStore()
const mode = useSidebarMode()
// Shown as "open" while it is closed: collapsed on a wide screen, the panel
// shut on a phone.
const sidebarShut = () => (mode.isPhone.value ? !ui.drawerOpen : mode.collapsed.value)
const crumbs = useBreadcrumbsStore()
</script>

<template>
  <footer class="statusbar">
    <BaseButton
      variant="plain"
      class="sb-item"
      data-test="toggle-sidebar"
      :title="sidebarShut() ? $t('nav.expand') : $t('nav.collapse')"
      :aria-label="sidebarShut() ? $t('nav.expand') : $t('nav.collapse')"
      @click="mode.toggle()"
    >
      <component :is="sidebarShut() ? PanelLeftOpen : PanelLeftClose" :size="14" />
    </BaseButton>

    <!-- where you are, published by whichever page is on screen -->
    <Breadcrumbs v-if="crumbs.items.length" :items="crumbs.items" class="sb-crumbs" />

    <span v-if="ui.pendingChord" class="sb-chord" data-test="statusbar-chord">
      {{ ui.pendingChord }}
    </span>

    <span class="sb-spacer" />

    <!-- transient note about work that finished; clears itself, see ui.flashStatus.
         The live region is always there (one that appears with its text is often
         not read); only the chip inside it comes and goes. -->
    <span
      class="sb-flash-region"
      role="status"
      aria-live="polite"
      data-test="statusbar-flash-region"
    >
      <Transition name="sb-flash">
        <span
          v-if="ui.statusFlash"
          class="sb-flash"
          :class="ui.statusFlash.tone"
          data-test="statusbar-flash"
        >
          <component
            :is="ui.statusFlash.tone === 'error' ? TriangleAlert : Check"
            :size="13"
            aria-hidden="true"
          />
          {{ ui.statusFlash.message }}
        </span>
      </Transition>
    </span>

    <!-- only once a sound is picked in Settings › Sounds; this device only -->
    <SoundMuteButton />

    <!-- a downloaded desktop update; renders nothing otherwise -->
    <UpdateIndicator />

    <!-- only while signed in with sync on; renders nothing otherwise -->
    <SyncIndicator />

    <!-- a phone has no room for the right rail, nor for a row of buttons
         beside the path: the calendar, panels and history are one menu -->
    <StatusBarMore v-if="mode.isPhone.value" />

    <RouterLink
      v-else
      to="/history"
      class="sb-item"
      data-test="statusbar-history"
      :title="$t('nav.history')"
      :aria-label="$t('nav.history')"
    >
      <History :size="14" />
    </RouterLink>
  </footer>
</template>

<style scoped>
.statusbar {
  position: relative;
  display: flex;
  align-items: center;
  gap: var(--space-1);
  /* Mirror of the TitleBar centering trick: the white bottom gutter above this
     bar blends in, so its 26px of centered content reads low. Grow the bar by
     --gutter and pull it back up with a negative top margin — its white now
     covers that gutter and its content centers across the full visual band,
     while the content well above stays put. flex: 0 0 keeps the height from
     being squeezed by content pressure; position: relative keeps the bar
     painting over the overlapped gutter. */
  flex: 0 0 calc(26px + var(--gutter));
  height: calc(26px + var(--gutter));
  margin-top: calc(-1 * var(--gutter));
  padding: 0 var(--space-2);
  background: var(--surface);
}
/* Every item in the bar shares one 20px box and one line-height, so an icon
   button, a text chip and the trail all centre on the same line instead of each
   sitting wherever its own inherited line-height (1.5, from body) puts it. */
.sb-item,
.sb-crumbs,
.sb-chord,
.sb-flash {
  height: 20px;
  line-height: 1;
}
.sb-item {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0 var(--space-1);
  border: none;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-muted);
  text-decoration: none;
  cursor: pointer;
  transition:
    background 0.12s ease,
    color 0.12s ease;
}
.sb-item:hover {
  background: var(--surface-hover);
  color: var(--text);
}
/* the trail yields before the bar's controls do: it is the only part that can
   be arbitrarily long, and it ellipsises rather than pushing them off the end */
.sb-crumbs {
  min-width: 0;
  flex: 0 1 auto;
}
/* pushes History to the far (right) end of the bar */
.sb-spacer {
  flex: 1 1 auto;
}
.sb-item.router-link-active {
  color: var(--primary);
}
.sb-chord {
  display: inline-flex;
  align-items: center;
  padding: 0 var(--space-1);
  border-radius: var(--radius-sm);
  background: var(--primary-soft);
  color: var(--primary);
  font-variant-numeric: tabular-nums;
  font-size: 0.7rem;
  font-weight: 700;
}
/* empty, it takes no width; min-width lets the chip inside still ellipsise */
.sb-flash-region {
  display: inline-flex;
  align-items: center;
  min-width: 0;
}
/* Borrows the chord chip's treatment on purpose. Muted text with no ground of
   its own goes unnoticed here, in the far corner from whatever the user just
   clicked. A tinted chip with an icon is the least this can be and still be
   noticed. */
.sb-flash {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  min-width: 0;
  padding: 0 var(--space-2);
  border-radius: var(--radius-sm);
  background: var(--primary-soft);
  color: var(--primary);
  font-size: 0.78rem;
  font-weight: 600;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.sb-flash.error {
  background: color-mix(in srgb, var(--danger) 14%, transparent);
  color: var(--danger);
}
.sb-flash-enter-active,
.sb-flash-leave-active {
  transition:
    opacity 0.18s ease,
    transform 0.18s ease;
}
.sb-flash-enter-from,
.sb-flash-leave-to {
  opacity: 0;
  transform: translateY(4px);
}
@media (prefers-reduced-motion: reduce) {
  .sb-flash-enter-active,
  .sb-flash-leave-active {
    transition: opacity 0.18s ease;
  }
  .sb-flash-enter-from,
  .sb-flash-leave-to {
    transform: none;
  }
}
</style>
