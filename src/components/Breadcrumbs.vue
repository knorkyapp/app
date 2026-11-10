<script setup lang="ts">
import { computed, ref } from 'vue'
import { DropdownMenuItem, DropdownMenuRoot, DropdownMenuTrigger } from 'reka-ui'
import { ChevronRight } from '@lucide/vue'
import type { Crumb } from '@/stores/breadcrumbs'
import { useIsPhone } from '@/composables/useIsPhone'
import { trailAt, useBreadcrumbFit, withoutTitleBar } from '@/composables/useBreadcrumbFit'
import AppDropdownContent from '@/components/ui/AppDropdownContent.vue'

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
</script>

<template>
  <div class="trail">
    <nav ref="nav" class="breadcrumbs" :aria-label="$t('nav.breadcrumb')" data-test="breadcrumbs">
      <template v-for="(it, i) in pieces" :key="it === 'more' ? '…' : `${i}-${it.label}`">
        <!-- the list hangs above the bar, outside the trail that clips -->
        <DropdownMenuRoot v-if="it === 'more'" :modal="false">
          <DropdownMenuTrigger
            class="crumb more"
            data-test="crumbs-more"
            :aria-label="$t('nav.hiddenCrumbs')"
            :title="$t('nav.hiddenCrumbs')"
          >
            …
          </DropdownMenuTrigger>
          <AppDropdownContent side="top" class="hidden-list" data-test="crumbs-hidden">
            <template v-for="crumb in drawn.hidden" :key="crumb.label">
              <DropdownMenuItem v-if="crumb.to" as-child>
                <RouterLink :to="crumb.to" class="app-menu-item">{{ crumb.label }}</RouterLink>
              </DropdownMenuItem>
              <!-- a step without a page of its own: named, not a way to go -->
              <DropdownMenuItem v-else class="app-menu-item" disabled>
                {{ crumb.label }}
              </DropdownMenuItem>
            </template>
          </AppDropdownContent>
        </DropdownMenuRoot>
        <RouterLink v-else-if="it.to && i < pieces.length - 1" :to="it.to" class="crumb">
          {{ it.label }}
        </RouterLink>
        <span v-else-if="i < pieces.length - 1" class="crumb">{{ it.label }}</span>
        <span v-else class="crumb current" aria-current="page">{{ it.label }}</span>
        <ChevronRight v-if="i < pieces.length - 1" :size="12" class="sep" aria-hidden="true" />
      </template>
    </nav>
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
</style>

<style>
.app-menu.hidden-list {
  min-width: 10rem;
  max-width: min(20rem, calc(100vw - 2 * var(--space-4)));
  border-radius: var(--radius);
}
.hidden-list .app-menu-item {
  font-size: 0.85rem;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
/* named like the others, only not a link */
.hidden-list .app-menu-item[data-disabled] {
  opacity: 1;
}
</style>
