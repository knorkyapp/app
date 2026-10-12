<script setup lang="ts">
import { computed, ref } from 'vue'
import { ChevronRight } from '@lucide/vue'
import type { Crumb } from '@/stores/breadcrumbs'
import { useIsPhone } from '@/composables/useIsPhone'
import { trailAt, useBreadcrumbFit, withoutTitleBar } from '@/composables/useBreadcrumbFit'

// Presentation only. What the trail says is decided by each page and carried by
// the breadcrumbs store; the status bar is the one place this is rendered.
// Too long for the bar, it collapses its middle behind a "…" that lists the
// hidden crumbs (useBreadcrumbFit); on a phone it leaves out what the title
// bar already names.
const props = defineProps<{ items: Crumb[] }>()

const isPhone = useIsPhone()
const trail = computed(() => (isPhone.value ? withoutTitleBar(props.items) : props.items))
const nav = ref<HTMLElement | null>(null)
const { level } = useBreadcrumbFit(nav, () => trail.value)
const drawn = computed(() => trailAt(trail.value, level.value))
// what is drawn, in order: crumbs, and the "…" where the hidden ones were
const pieces = computed<(Crumb | 'more')[]>(() => [
  ...drawn.value.before,
  ...(drawn.value.hidden.length ? (['more'] as const) : []),
  ...drawn.value.after,
])
const open = ref(false)
</script>

<template>
  <div class="trail" @keydown.escape="open = false">
    <nav ref="nav" class="breadcrumbs" :aria-label="$t('nav.breadcrumb')" data-test="breadcrumbs">
      <template v-for="(it, i) in pieces" :key="it === 'more' ? '…' : `${i}-${it.label}`">
        <button
          v-if="it === 'more'"
          type="button"
          class="crumb more"
          data-test="crumbs-more"
          aria-haspopup="menu"
          :aria-expanded="open"
          :aria-label="$t('nav.hiddenCrumbs')"
          :title="$t('nav.hiddenCrumbs')"
          @click="open = !open"
        >
          …
        </button>
        <RouterLink v-else-if="it.to && i < pieces.length - 1" :to="it.to" class="crumb">
          {{ it.label }}
        </RouterLink>
        <span v-else-if="i < pieces.length - 1" class="crumb">{{ it.label }}</span>
        <span v-else class="crumb current" aria-current="page">{{ it.label }}</span>
        <ChevronRight v-if="i < pieces.length - 1" :size="12" class="sep" aria-hidden="true" />
      </template>
    </nav>
    <template v-if="open">
      <div class="backdrop" @click="open = false" />
      <ul class="hidden-list" role="menu" data-test="crumbs-hidden">
        <li v-for="it in drawn.hidden" :key="it.label" role="none">
          <RouterLink v-if="it.to" :to="it.to" role="menuitem" @click="open = false">
            {{ it.label }}
          </RouterLink>
          <span v-else role="menuitem">{{ it.label }}</span>
        </li>
      </ul>
    </template>
  </div>
</template>

<style scoped>
.trail {
  position: relative;
  display: flex;
  min-width: 0;
}
/* sized for the status bar, the only place this renders */
.breadcrumbs {
  display: flex;
  align-items: center;
  gap: 1px;
  min-width: 0;
  font-size: 0.72rem;
  /* not the inherited 1.5: the trail sits in a fixed-height bar, and a line box
     taller than the glyphs is what threw it off the toggle beside it */
  line-height: 1;
  color: var(--text-muted);
  white-space: nowrap;
  overflow: hidden;
}
.crumb {
  /* the crumbs before the page keep their names (up to a cap): the trail
     collapses instead of squeezing every one of them to a stub */
  flex: none;
  max-width: 12rem;
  color: var(--text-muted);
  text-decoration: none;
  border-radius: var(--radius-sm);
  padding: 3px 4px;
  overflow: hidden;
  text-overflow: ellipsis;
}
.crumb:hover {
  color: var(--text);
  background: var(--surface-hover);
}
.crumb.current {
  color: var(--text);
  font-weight: 600;
  /* the page itself is the one that yields, once nothing is left to collapse */
  flex: 0 1 auto;
  min-width: 0;
  max-width: none;
}
.more {
  border: none;
  background: transparent;
  font: inherit;
  cursor: pointer;
}
.sep {
  color: var(--text-muted);
  flex: none;
}
.backdrop {
  position: fixed;
  inset: 0;
  z-index: 90;
}
/* opens upwards: the trail sits in the bar at the bottom of the window */
.hidden-list {
  position: absolute;
  bottom: calc(100% + var(--space-1));
  left: 0;
  z-index: 91;
  min-width: 10rem;
  max-width: min(20rem, calc(100vw - 2 * var(--space-4)));
  margin: 0;
  padding: var(--space-1);
  list-style: none;
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  box-shadow: 0 6px 24px rgba(20, 30, 50, 0.18);
}
.hidden-list a,
.hidden-list span {
  display: block;
  padding: var(--space-2) var(--space-3);
  border-radius: var(--radius-sm);
  color: var(--text);
  font-size: 0.85rem;
  text-decoration: none;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.hidden-list a:hover {
  background: var(--surface-hover);
}
</style>
