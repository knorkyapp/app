<script setup lang="ts">
import { computed } from 'vue'
import {
  DropdownMenuItemIndicator,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuRoot,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from 'reka-ui'
import { ArrowUpDown, Check } from '@lucide/vue'
import AppDropdownContent from '@/components/ui/AppDropdownContent.vue'
import { useSettingsStore } from '@/stores/settings'
import {
  DEFAULT_TASK_GROUPING,
  DEFAULT_TASK_SORT,
  TASK_GROUPINGS,
  TASK_SORTS,
  isTaskGrouping,
  isTaskSort,
} from '@/utils/taskOrder'

// The task list's order and headings, at the end of the project pills. One
// choice for every list, kept with the account (settings.taskSort and
// taskGrouping). The button is marked while either differs from the default.
const settings = useSettingsStore()

const sort = computed({
  get: () => settings.taskSort,
  set: (v: string) => {
    if (isTaskSort(v)) settings.taskSort = v
  },
})
const grouping = computed({
  get: () => settings.taskGrouping,
  set: (v: string) => {
    if (isTaskGrouping(v)) settings.taskGrouping = v
  },
})
const changed = computed(
  () => sort.value !== DEFAULT_TASK_SORT || grouping.value !== DEFAULT_TASK_GROUPING,
)
</script>

<template>
  <DropdownMenuRoot>
    <DropdownMenuTrigger
      class="sort-toggle"
      :class="{ changed }"
      data-test="task-sort-open"
      :title="$t('tasks.sortMenu')"
      :aria-label="$t('tasks.sortMenu')"
    >
      <ArrowUpDown :size="14" />
    </DropdownMenuTrigger>
    <AppDropdownContent align="end" class="sort-menu" data-test="task-sort-menu">
      <DropdownMenuLabel class="sort-label">{{ $t('tasks.sortBy') }}</DropdownMenuLabel>
      <DropdownMenuRadioGroup v-model="sort">
        <DropdownMenuRadioItem
          v-for="s in TASK_SORTS"
          :key="s"
          :value="s"
          class="app-menu-item sort-item"
          :data-test="`task-sort-${s}`"
        >
          <span class="mark">
            <DropdownMenuItemIndicator>
              <Check :size="14" />
            </DropdownMenuItemIndicator>
          </span>
          {{ $t(`tasks.sort.${s}`) }}
        </DropdownMenuRadioItem>
      </DropdownMenuRadioGroup>
      <DropdownMenuSeparator class="app-menu-sep" />
      <DropdownMenuLabel class="sort-label">{{ $t('tasks.groupBy') }}</DropdownMenuLabel>
      <DropdownMenuRadioGroup v-model="grouping">
        <DropdownMenuRadioItem
          v-for="g in TASK_GROUPINGS"
          :key="g"
          :value="g"
          class="app-menu-item sort-item"
          :data-test="`task-group-${g}`"
        >
          <span class="mark">
            <DropdownMenuItemIndicator>
              <Check :size="14" />
            </DropdownMenuItemIndicator>
          </span>
          {{ $t(`tasks.grouping.${g}`) }}
        </DropdownMenuRadioItem>
      </DropdownMenuRadioGroup>
    </AppDropdownContent>
  </DropdownMenuRoot>
</template>

<style scoped>
/* round, as tall as the pills beside it, like the filter's closed box */
.sort-toggle {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: var(--pill-h, 30px);
  height: var(--pill-h, 30px);
  padding: 0;
  border: 1px solid var(--border);
  border-radius: 999px;
  background: var(--surface);
  color: var(--text-muted);
  cursor: pointer;
}
.sort-toggle:hover {
  border-color: color-mix(in srgb, var(--primary) 35%, var(--border));
  color: var(--text);
}
.sort-toggle.changed {
  border-color: var(--primary);
  color: var(--primary);
}
.sort-toggle:focus-visible {
  outline: 2px solid var(--primary);
  outline-offset: 2px;
}
</style>

<!-- Not scoped: the menu is moved to the end of the page. -->
<style>
.sort-menu .sort-label {
  padding: var(--space-1) var(--space-3);
  color: var(--text-muted);
  font-size: 0.78rem;
}
.sort-menu .sort-item {
  display: flex;
  align-items: center;
  gap: var(--space-2);
}
.sort-menu .mark {
  display: inline-flex;
  width: 14px;
}
</style>
