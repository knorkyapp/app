<script setup lang="ts">
import DailyTotalSwitch from '@/components/DailyTotalSwitch.vue'
import TodayClientGroup from '@/components/TodayClientGroup.vue'
import AppPopoverContent from '@/components/ui/AppPopoverContent.vue'
import { useFormat } from '@/composables/useFormat'
import { useDailyTotalMark } from '@/composables/useDailyTotalMark'
import type { TodayRow, TodayWorkspaceSection } from '@/composables/useTodayByClient'

// Today's total broken down per workspace, each with its switch, then per client
// and project, then per task, under the title bar's
// day total, inside its `PopoverRoot`. What a click on a task does is the
// owner's (TodayTotal), since the side panel it opens has to outlive this popup.
defineProps<{ totalMs: number; sections: TodayWorkspaceSection[] }>()
const emit = defineEmits<{ pick: [row: TodayRow] }>()
const fmt = useFormat()
const { markWorkspace, isSaving } = useDailyTotalMark()
</script>

<template>
  <AppPopoverContent align="end">
    <div class="pop" data-test="today-pop">
      <div class="today-head">
        <span>{{ $t('top.workedToday') }}</span>
        <strong>{{ fmt.duration(totalMs) }}</strong>
      </div>
      <div v-if="sections.length" class="sections">
        <section v-for="s in sections" :key="s.key" class="groups" data-test="today-workspace">
          <header v-if="s.workspaceId && s.name" class="workspace">
            <span class="workspace-name" data-test="today-workspace-name">{{ s.name }}</span>
            <DailyTotalSwitch
              :id="s.workspaceId"
              :name="s.name"
              :checked="s.inDailyTotal"
              :saving="isSaving(s.workspaceId)"
              @change="markWorkspace(s.workspaceId!, $event)"
            />
          </header>
          <TodayClientGroup
            v-for="g in s.groups"
            :key="g.key"
            :group="g"
            :left-out="!s.inDailyTotal"
            @pick="emit('pick', $event)"
          />
        </section>
      </div>
      <p v-else class="td-empty muted">{{ $t('top.todayEmpty') }}</p>
    </div>
  </AppPopoverContent>
</template>

<style scoped>
/* The breakdown, anchored to the right edge like the other title-bar popups,
   scrolling when the window is too short for it.
   A raised card lit from above: a lighter top edge, a soft fall-off below. */
.pop {
  min-width: 260px;
  max-width: min(380px, calc(100vw - 16px));
  max-height: var(--reka-popover-content-available-height);
  overflow-y: auto;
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
   the screen under the title bar, 8px from either edge (the popup is moved
   onto the screen), like the client switcher's list */
@media (max-width: 640px) {
  .pop {
    width: calc(100vw - 16px);
    min-width: 0;
    max-width: none;
    max-height: min(70vh, var(--reka-popover-content-available-height));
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
.sections {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}
.workspace {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  padding: 0 var(--space-2);
}
.workspace-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 0.7rem;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: var(--text-muted);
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
