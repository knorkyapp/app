<script setup lang="ts">
import { useFormat } from '@/composables/useFormat'
import GoalDots from '@/components/GoalDots.vue'
import TodayTaskList from '@/components/TodayTaskList.vue'
import type { TodayClientGroup, TodayRow } from '@/composables/useTodayByClient'

// One heading in the day's breakdown: a client with its time and goal circles,
// then its projects on small lines of their own with their tasks; or a project
// without a client. Work in a workspace left out of the total stays listed, dimmed.
defineProps<{ group: TodayClientGroup; leftOut: boolean }>()
const emit = defineEmits<{ pick: [row: TodayRow] }>()
const fmt = useFormat()
</script>

<template>
  <section class="group" :class="{ 'left-out': leftOut }" data-test="today-client">
    <header class="client">
      <span v-if="group.color" class="swatch" :style="{ background: group.color }" />
      <span class="client-name" data-test="today-client-name">
        {{ group.name ?? $t('top.todayUnplaced') }}
      </span>
      <strong class="client-time" data-test="today-client-time">
        {{ fmt.duration(group.ms) }}
      </strong>
      <GoalDots v-if="group.goals.length" :goals="group.goals" :done-ms="group.ms" />
    </header>
    <TodayTaskList v-if="group.rows.length" :rows="group.rows" @pick="emit('pick', $event)" />
    <div v-for="p in group.projects" :key="p.projectId" class="project" data-test="today-project">
      <div class="project-head">
        <span class="swatch small" :style="{ background: p.color }" />
        <span class="project-name" data-test="today-project-name">{{ p.name }}</span>
        <span class="project-time">{{ fmt.duration(p.ms) }}</span>
      </div>
      <TodayTaskList :rows="p.rows" @pick="emit('pick', $event)" />
    </div>
  </section>
</template>

<style scoped>
.left-out {
  opacity: 0.5;
}
.client,
.project-head {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding: 0 var(--space-2);
}
.client {
  min-height: 28px;
}
.project-head {
  min-height: 24px;
  padding-left: calc(var(--space-2) + var(--space-3));
}
/* the rows of a project sit one step further in than its line */
.project :deep(ul) {
  padding-left: calc(var(--space-3) * 2);
}
.swatch {
  flex: 0 0 auto;
  width: 8px;
  height: 8px;
  border-radius: 50%;
  box-shadow: inset 0 -1px 1px color-mix(in srgb, black 30%, transparent);
}
.swatch.small {
  width: 6px;
  height: 6px;
}
.client-name,
.project-name {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--text-muted);
}
.client-name {
  font-size: 0.78rem;
  font-weight: 600;
  letter-spacing: 0.02em;
}
.project-name {
  font-size: 0.74rem;
}
.client-time {
  flex: 0 0 auto;
  font-variant-numeric: tabular-nums;
}
.project-time {
  flex: 0 0 auto;
  font-size: 0.74rem;
  font-variant-numeric: tabular-nums;
  color: var(--text-muted);
}
</style>
