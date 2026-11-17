<script setup lang="ts">
import { computed } from 'vue'
import { X } from '@lucide/vue'
import { DialogTitle } from 'reka-ui'
import { useSettingsStore } from '@/stores/settings'
import { useFormat } from '@/composables/useFormat'
import AppDialog from '@/components/ui/AppDialog.vue'
import type { DayNode } from '@/utils/activityTree'
import type { DayTaskRow } from '@/composables/useDashboardStats'
import BaseButton from '@/components/ui/BaseButton.vue'

const props = defineProps<{ day: DayNode; rows: DayTaskRow[] }>()
const emit = defineEmits<{ select: [string]; close: [] }>()

const settings = useSettingsStore()
const fmt = useFormat()

const dateLabel = computed(() =>
  new Intl.DateTimeFormat(settings.locale, {
    weekday: 'short',
    day: 'numeric',
    month: 'long',
  }).format(new Date(props.day.date + 'T00:00')),
)
</script>

<template>
  <AppDialog max-width="460px" data-test="day-tasks-modal" @close="emit('close')">
    <header class="head">
      <DialogTitle as="h2" class="title">
        {{ dateLabel }} <span class="total">· {{ fmt.duration(day.ms) }}</span>
      </DialogTitle>
      <BaseButton
        variant="plain"
        class="icon"
        :title="$t('common.close')"
        :aria-label="$t('common.close')"
        data-test="day-tasks-close"
        @click="emit('close')"
      >
        <X :size="18" />
      </BaseButton>
    </header>

    <p v-if="rows.length === 0" class="muted" data-test="day-tasks-empty">
      {{ $t('dashboard.dayTasksEmpty') }}
    </p>
    <ul v-else class="task-list">
      <li v-for="row in rows" :key="row.taskId">
        <BaseButton
          variant="plain"
          class="task-row"
          data-test="day-task-row"
          @click="emit('select', row.taskId)"
        >
          <span class="task-title">{{ row.title }}</span>
          <span class="task-total">{{ fmt.duration(row.ms) }}</span>
        </BaseButton>
      </li>
    </ul>
  </AppDialog>
</template>

<style scoped>
.head {
  display: flex;
  align-items: center;
  gap: var(--space-2);
}
.title {
  flex: 1 1 auto;
  min-width: 0;
  margin: 0;
  word-break: break-word;
  font-size: 1.05rem;
}
.title .total {
  font-variant-numeric: tabular-nums;
  color: var(--text-muted);
  font-weight: 400;
}
.icon {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 34px;
  height: 34px;
  padding: 0;
  border-radius: 50%;
  border: 1px solid transparent;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
}
.icon:hover {
  background: var(--surface-hover);
  color: var(--text);
}
.task-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
}
.task-row {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  width: 100%;
  padding: var(--space-2) var(--space-3);
  background: none;
  border: 1px solid transparent;
  border-radius: var(--radius-sm);
  color: inherit;
  font: inherit;
  font-weight: 400;
  text-align: left;
  cursor: pointer;
}
.task-row:hover {
  background: var(--surface-hover);
}
.task-title {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.task-total {
  flex: none;
  font-variant-numeric: tabular-nums;
  font-weight: 700;
}
</style>
