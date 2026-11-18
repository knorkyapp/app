<script setup lang="ts">
import { computed } from 'vue'
import { Bookmark, ChevronRight } from '@lucide/vue'
import { useSavedViewsStore } from '@/stores/savedViews'
import { useSettingsStore } from '@/stores/settings'
import { routeQueryFrom } from '@/composables/useReportQuery'
import { useSidebarMode } from '@/composables/useSidebarMode'
import type { SavedView } from '@/domain/types'
import BaseButton from '@/components/ui/BaseButton.vue'

// A saved view under the workspace it belongs to — the same place its clients
// and loose projects hang, because that is what it is scoped to.
const props = defineProps<{ workspaceId: string }>()

const savedViews = useSavedViewsStore()
const settings = useSettingsStore()
const mode = useSidebarMode()

// Nothing renders at all when a workspace has no views: an empty group would
// cost a row of the tree on every workspace to say nothing.
const views = computed(() => savedViews.forWorkspace(props.workspaceId))

// Folds like a workspace section does, and remembers it the same way — through
// settings, so it survives a restart. Collapsed to icons, the group has no
// header to click, so it always shows: a fold with no visible label would be a
// dead end.
const collapsed = computed(
  () => !mode.collapsed.value && settings.collapsedViewGroupIds.includes(props.workspaceId),
)

function toggle() {
  const set = new Set(settings.collapsedViewGroupIds)
  if (set.has(props.workspaceId)) set.delete(props.workspaceId)
  else set.add(props.workspaceId)
  settings.collapsedViewGroupIds = [...set]
}

// A link, not a click handler: the report keeps its whole state in the URL, so
// a saved view already *is* a location. That buys middle-click, back/forward
// and copy-link for free, and keeps this component free of the report's stores.
function target(view: SavedView) {
  return { path: '/reports/detailed', query: routeQueryFrom(view.query, view.groupBy, view.mode) }
}
</script>

<template>
  <div
    v-if="views.length"
    class="views"
    :class="{ narrow: mode.collapsed.value }"
    data-test="sidebar-views"
  >
    <BaseButton
      v-if="!mode.collapsed.value"
      variant="plain"
      class="group-head"
      :aria-expanded="!collapsed"
      :data-test="`sidebar-views-toggle-${workspaceId}`"
      @click="toggle"
    >
      <ChevronRight class="chevron" :class="{ open: !collapsed }" :size="12" aria-hidden="true" />
      <span class="group-name">{{ $t('report.views.short') }}</span>
      <span class="count">{{ views.length }}</span>
    </BaseButton>

    <div v-if="!collapsed" class="view-rows">
      <RouterLink
        v-for="v in views"
        :key="v.id"
        class="viewrow"
        :to="target(v)"
        :title="v.name"
        :data-test="`sidebar-view-${v.id}`"
      >
        <Bookmark :size="12" class="glyph" aria-hidden="true" />
        <span v-if="!mode.collapsed.value" class="viewname">{{ v.name }}</span>
      </RouterLink>
    </div>
  </div>
</template>

<style scoped>
.views {
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin-top: var(--space-1);
}
.view-rows {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

/* Quieter than the workspace head above it: this is a fold inside a workspace,
   not another workspace. */
.group-head {
  display: flex;
  align-items: center;
  gap: var(--space-1);
  width: 100%;
  padding: var(--space-1) var(--space-2);
  border: none;
  border-radius: var(--radius);
  background: transparent;
  color: var(--text-muted);
  font-size: 0.7rem;
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  text-align: left;
}
.group-head:hover {
  filter: none;
  background: var(--surface-hover);
  color: var(--text);
}
.chevron {
  flex: none;
  transition: transform 0.15s ease;
}
.chevron.open {
  transform: rotate(90deg);
}
.group-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
/* pushed to the far end so the fold reads "Views … 3" rather than a cramped pair */
.count {
  margin-left: auto;
  font-weight: 500;
  letter-spacing: 0;
  opacity: 0.7;
}

/* Deliberately quieter than a client row: views are a shortcut hanging off the
   workspace, not another level of the hierarchy. */
.viewrow {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  min-width: 0;
  padding: var(--space-1) var(--space-3);
  border: 1px solid transparent;
  border-radius: var(--radius);
  color: var(--text-muted);
  text-decoration: none;
  font-size: 0.85rem;
}
.viewrow:hover {
  background: var(--surface-hover);
  color: var(--text);
}
.glyph {
  flex: none;
}
.viewname {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
/* collapsed sidebar: the label is gone, so the bookmark centres like the other
   icon-only rows rather than sitting against the left padding */
.views.narrow .viewrow {
  justify-content: center;
  padding: var(--space-1);
}
</style>
