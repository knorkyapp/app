<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, type Component } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { CalendarDays, CircleDot, Ellipsis, History, SlidersHorizontal } from '@lucide/vue'
import { ISSUES_PANEL_ID, REPORT_PANEL_ID } from '@/panels/registry'
import { usePanelToggle } from '@/composables/usePanelToggle'

// A phone's status bar has room for the path, not for a row of buttons: the
// calendar, the two side panels and the history open from this one "more"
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
    id: 'history',
    label: 'nav.history',
    icon: History,
    active: route.path.startsWith('/history'),
    run: () => void router.push('/history'),
  },
])
const anyActive = computed(() => items.value.some((i) => i.active))

const open = ref(false)
const trigger = ref<HTMLButtonElement | null>(null)
const menu = ref<HTMLElement | null>(null)
const menuStyle = ref<Record<string, string>>({})

const buttons = () => [...(menu.value?.querySelectorAll<HTMLButtonElement>('button') ?? [])]

async function show() {
  const r = trigger.value?.getBoundingClientRect()
  if (!r) return
  menuStyle.value = {
    bottom: `${window.innerHeight - r.top + 6}px`,
    right: `${Math.max(8, window.innerWidth - r.right)}px`,
  }
  open.value = true
  window.addEventListener('resize', onResize)
  await nextTick()
  buttons()[0]?.focus()
}
function close(refocus = false) {
  open.value = false
  window.removeEventListener('resize', onResize)
  if (refocus) trigger.value?.focus()
}
const onResize = () => close()
onBeforeUnmount(() => window.removeEventListener('resize', onResize))

function choose(item: Item) {
  close()
  item.run()
}

function onKey(e: KeyboardEvent) {
  if (e.key === 'Escape') {
    e.preventDefault()
    close(true)
    return
  }
  if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
  e.preventDefault()
  const list = buttons()
  const at = list.indexOf(document.activeElement as HTMLButtonElement)
  const step = e.key === 'ArrowDown' ? 1 : -1
  list[(at + step + list.length) % list.length]?.focus()
}
</script>

<template>
  <button
    ref="trigger"
    type="button"
    class="sb-item more"
    :class="{ active: anyActive }"
    aria-haspopup="menu"
    :aria-expanded="open"
    :title="$t('nav.more')"
    :aria-label="$t('nav.more')"
    data-test="statusbar-more"
    @click="open ? close() : show()"
  >
    <Ellipsis :size="16" />
  </button>
  <Teleport to="body">
    <div v-if="open" class="backdrop" @click="close()" />
    <ul
      v-if="open"
      ref="menu"
      class="more-menu"
      role="menu"
      :style="menuStyle"
      data-test="statusbar-more-menu"
      @keydown="onKey"
    >
      <li v-for="item in items" :key="item.id" role="none">
        <button
          type="button"
          role="menuitem"
          class="item"
          :class="{ active: item.active }"
          :data-test="`more-${item.id}`"
          @click="choose(item)"
        >
          <component :is="item.icon" :size="18" aria-hidden="true" />
          {{ $t(item.label) }}
        </button>
      </li>
    </ul>
  </Teleport>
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
.backdrop {
  position: fixed;
  inset: 0;
  z-index: 90;
}
.more-menu {
  position: fixed;
  z-index: 91;
  min-width: 190px;
  margin: 0;
  padding: var(--space-1);
  list-style: none;
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  box-shadow: 0 8px 24px rgba(20, 30, 50, 0.18);
}
.item {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  width: 100%;
  /* a finger's height */
  min-height: 44px;
  padding: 0 var(--space-3);
  border: none;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text);
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.item:hover,
.item:focus-visible {
  background: var(--surface-hover);
  filter: none;
}
.item svg {
  color: var(--text-muted);
}
.item.active,
.item.active svg {
  color: var(--primary);
}
</style>
