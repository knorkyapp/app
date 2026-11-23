<script setup lang="ts">
import { ref } from 'vue'
import { ChevronDown, ChevronUp } from '@lucide/vue'
import { useHeightTransition } from '@/composables/useHeightTransition'
import { useWorkGoalChoice } from '@/composables/useWorkGoalChoice'
import WeekGoal from '@/components/goal/WeekGoal.vue'
import MonthGoalRow from '@/components/goal/MonthGoalRow.vue'
import MonthGoalPlan from '@/components/goal/MonthGoalPlan.vue'
import type { ClientGoal } from '@/domain/types'
import BaseButton from '@/components/ui/BaseButton.vue'

// A client's work goals. Collapsed: the month against the goal picked, then
// the week. Expanded: the week, then the month's plan to reach that goal. The
// parts live in `components/goal/`.
const props = defineProps<{
  goals: ClientGoal[]
  weekMs: number
  monthMs: number
  compact?: boolean
  daily?: Map<string, number>
  /** Render the expand/collapse chevron (parent owns the expanded state). */
  toggleable?: boolean
  /** No card of its own: it sits in one already (a dashboard widget). */
  bare?: boolean
}>()

const emit = defineEmits<{ toggle: [] }>()
// compact and full are different content, so the height between them is animated
const body = ref<HTMLElement | null>(null)
useHeightTransition(body, () => props.compact)

const choice = useWorkGoalChoice(
  () => props.goals,
  () => props.monthMs,
)
</script>

<template>
  <div class="goal" :class="{ card: !bare, bare, compact, toggleable }">
    <!-- the height of this box is animated when the variant changes -->
    <div ref="body" class="stack goal-body">
      <MonthGoalRow
        v-if="compact"
        :month-ms="monthMs"
        :goal="choice.activeGoal.value"
        :choices="choice.choices.value"
        @pick="choice.pick"
      />
      <WeekGoal
        :goals="goals"
        :sorted-goals="choice.sortedGoals.value"
        :week-ms="weekMs"
        :month-ms="monthMs"
        :daily="daily"
        :compact="compact"
        :active-goal="choice.activeGoal.value"
        :name-of="choice.nameOf"
      />
      <template v-if="!compact && choice.activeGoal.value">
        <div class="rule" />
        <MonthGoalPlan
          :goal="choice.activeGoal.value"
          :goal-name="choice.activeGoalName.value"
          :month-ms="monthMs"
          :daily="daily"
          :choices="choice.choices.value"
          @pick="choice.pick"
        />
      </template>
    </div>
    <BaseButton
      v-if="toggleable"
      variant="plain"
      class="goal-toggle"
      :data-test="compact ? 'goal-expand' : 'goal-collapse'"
      :aria-expanded="!compact"
      :aria-label="compact ? $t('goal.expandHint') : $t('goal.collapseHint')"
      :title="compact ? $t('goal.expandHint') : $t('goal.collapseHint')"
      @click="emit('toggle')"
    >
      <ChevronDown v-if="compact" :size="14" />
      <ChevronUp v-else :size="14" />
    </BaseButton>
  </div>
</template>

<style scoped>
.goal {
  position: relative; /* anchors the chevron to the bottom border */
  transition: padding 0.22s ease;
}
.goal-body {
  gap: var(--space-3);
}
/* compact variant: lean strip for the Tasks page */
.goal.compact {
  padding: var(--space-2) var(--space-4);
}
.goal.compact .goal-body {
  gap: var(--space-2);
}
/* inside a widget the widget's card gives the padding */
.goal.bare,
.goal.bare.compact {
  padding: 0;
}
/* the protruding half of the chevron needs room before whatever follows */
.goal.toggleable {
  margin-bottom: var(--space-2);
}
/* ...and its upper half must land in padding, not on the last line of text */
.goal.toggleable.compact {
  padding-bottom: var(--space-3);
}
/* chevron disclosure, centred on and straddling the card's bottom border */
.goal-toggle {
  position: absolute;
  bottom: 0;
  left: 50%;
  transform: translate(-50%, 50%);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  padding: 0;
  border: 1px solid var(--border);
  border-radius: 999px;
  background: var(--surface);
  color: var(--text-muted);
  cursor: pointer;
  transition:
    color 0.12s ease,
    border-color 0.12s ease;
}
.goal-toggle:hover {
  border-color: color-mix(in srgb, var(--primary) 35%, var(--border));
  color: var(--text);
}
.goal-toggle:focus-visible {
  outline: none;
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--text) 45%, transparent);
}
@media (prefers-reduced-motion: reduce) {
  .goal,
  .goal-toggle {
    transition: none;
  }
}
/* section rule: week above it, month below */
.rule {
  height: 1px;
  background: var(--border);
}
</style>
