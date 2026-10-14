<script setup lang="ts">
import TodayClientGroup from '@/components/TodayClientGroup.vue'
import { useFormat } from '@/composables/useFormat'
import type { TodayClientGroup as Group, TodayRow } from '@/composables/useTodayByClient'

// Today's total broken down per client, then per task, under the title bar's
// day total. What a click on a task does is the owner's (TodayTotal), since
// the side panel it opens has to outlive this popup.
defineProps<{ totalMs: number; groups: Group[] }>()
const emit = defineEmits<{ pick: [row: TodayRow] }>()
const fmt = useFormat()
</script>

<template>
  <div class="pop" data-test="today-pop" @click.stop>
    <div class="today-head">
      <span>{{ $t('top.workedToday') }}</span>
      <strong>{{ fmt.duration(totalMs) }}</strong>
    </div>
    <div v-if="groups.length" class="groups">
      <TodayClientGroup
        v-for="g in groups"
        :key="g.clientId ?? ''"
        :group="g"
        @pick="emit('pick', $event)"
      />
    </div>
    <p v-else class="td-empty muted">{{ $t('top.todayEmpty') }}</p>
  </div>
</template>

<style scoped>
/* The breakdown, anchored to the right edge like the other title-bar popups.
   A raised card lit from above: a lighter top edge, a soft fall-off below. */
.pop {
  position: absolute;
  top: calc(100% + 4px);
  right: 0;
  z-index: 50;
  min-width: 260px;
  max-width: 380px;
  padding: var(--space-2);
  background: linear-gradient(
    to bottom,
    color-mix(in srgb, var(--surface), white 4%),
    var(--surface) 40%,
    color-mix(in srgb, var(--surface), black 3%)
  );
  border: 1px solid var(--border);
  border-radius: var(--radius);
  box-shadow:
    inset 0 1px 0 color-mix(in srgb, white 10%, transparent),
    0 1px 2px color-mix(in srgb, black 20%, transparent),
    0 12px 28px color-mix(in srgb, black 28%, transparent);
}
/* on a phone the bar is too narrow to anchor to a button: the breakdown spans
   the screen under the title bar, like the client switcher's list */
@media (max-width: 640px) {
  .pop {
    position: fixed;
    top: calc(50px + var(--space-1));
    left: var(--space-2);
    right: var(--space-2);
    min-width: 0;
    max-width: none;
    max-height: 70vh;
    overflow-y: auto;
  }
}
.today-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: var(--space-3);
  padding: 0 var(--space-2) var(--space-2);
  margin-bottom: var(--space-1);
  border-bottom: 1px solid var(--border);
  box-shadow: 0 1px 0 color-mix(in srgb, white 5%, transparent);
}
.today-head span {
  font-size: 0.7rem;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: var(--text-muted);
}
.today-head strong {
  font-variant-numeric: tabular-nums;
}
.groups {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}
.td-empty {
  margin: 0;
  padding: var(--space-1) var(--space-2);
  font-size: 0.85rem;
}
</style>
