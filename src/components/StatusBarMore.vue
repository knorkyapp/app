<script setup lang="ts">
import { computed, ref, type Component } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { DropdownMenuItem, DropdownMenuRoot, DropdownMenuTrigger } from 'reka-ui'
import {
  CalendarCheck,
  CalendarDays,
  CircleDot,
  Ellipsis,
  History,
  SlidersHorizontal,
  StickyNote,
} from '@lucide/vue'
import {
  DAY_REVIEW_PANEL_ID,
  ISSUES_PANEL_ID,
  NOTES_PANEL_ID,
  REPORT_PANEL_ID,
} from '@/panels/registry'
import { usePanelToggle } from '@/composables/usePanelToggle'
import AppDropdownContent from '@/components/ui/AppDropdownContent.vue'

// A phone's status bar has room for the path, not for a row of buttons: the
// calendar, the side panels and the history open from this one "more"
// button instead. The menu opens upwards, at the bar's right end. A wide
// screen has them in the right rail and the bar.
const route = useRoute()
const router = useRouter()
const { openPanel, toggle } = usePanelToggle()

interface Item {
  id: string
  label: string
  icon: Component
  active: boolean
  run: () => void
}

const items = computed<Item[]>(() => [
  {
    id: 'calendar',
    label: 'nav.calendar',
    icon: CalendarDays,
    active: route.path === '/calendar',
    run: () => void router.push('/calendar'),
  },
  {
    id: 'issues',
    label: 'nav.issues',
    icon: CircleDot,
    active: openPanel.value === ISSUES_PANEL_ID,
    run: () => toggle(ISSUES_PANEL_ID),
  },
  {
    id: 'report',
    label: 'nav.report',
    icon: SlidersHorizontal,
    active: openPanel.value === REPORT_PANEL_ID,
    run: () => toggle(REPORT_PANEL_ID),
  },
  {
    id: 'day-review',
    label: 'dayReview.title',
    icon: CalendarCheck,
    active: openPanel.value === DAY_REVIEW_PANEL_ID,
    run: () => toggle(DAY_REVIEW_PANEL_ID),
  },
  {
    id: 'notes',
    label: 'notes.title',
    icon: StickyNote,
    active: openPanel.value === NOTES_PANEL_ID,
    run: () => toggle(NOTES_PANEL_ID),
  },
  {
    id: 'history',
    label: 'nav.history',
    icon: History,
    active: route.path.startsWith('/history'),
    run: () => void router.push('/history'),
  },
])
const anyActive = computed(() => items.value.some((i) => i.active))

const open = ref(false)
</script>

<template>
  <DropdownMenuRoot v-model:open="open">
    <DropdownMenuTrigger
      class="sb-item more"
      :class="{ active: anyActive }"
      :title="$t('nav.more')"
      :aria-label="$t('nav.more')"
      data-test="statusbar-more"
    >
      <Ellipsis :size="16" />
    </DropdownMenuTrigger>
    <AppDropdownContent
      side="top"
      align="end"
      :side-offset="6"
      class="more-menu"
      data-test="statusbar-more-menu"
    >
      <DropdownMenuItem
        v-for="item in items"
        :key="item.id"
        class="app-menu-item more-item"
        :class="{ active: item.active }"
        :data-test="`more-${item.id}`"
        @select="item.run()"
      >
        <component :is="item.icon" :size="18" aria-hidden="true" />
        {{ $t(item.label) }}
      </DropdownMenuItem>
    </AppDropdownContent>
  </DropdownMenuRoot>
</template>

<style scoped>
/* the same box as the bar's other items (StatusBar.vue), a little wider for a thumb */
.more {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 32px;
  height: 20px;
  padding: 0 var(--space-1);
  border: none;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
}
.more:hover,
.more[aria-expanded='true'] {
  background: var(--surface-hover);
  color: var(--text);
}
.more.active {
  color: var(--primary);
}
</style>

<style>
.app-menu.more-menu {
  min-width: 190px;
}
/* Both classes, so it wins over the plain .app-menu-item whatever order the
   two stylesheets load in. */
.app-menu-item.more-item {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  /* a finger's height */
  min-height: 44px;
  padding-top: 0;
  padding-bottom: 0;
}
.more-item svg {
  color: var(--text-muted);
}
.more-item.active,
.more-item.active svg {
  color: var(--primary);
}
</style>
