<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useFormat } from '@/composables/useFormat'
import type { TodayGoal } from '@/utils/workGoal'

// One circle per client goal, smallest first: filled once today's work covers
// that goal's share of today, hollow until then. Each names itself on hover;
// the row reads as one picture to a screen reader.
const props = defineProps<{ goals: TodayGoal[]; doneMs: number }>()
const { t } = useI18n()
const fmt = useFormat()

const dots = computed(() =>
  props.goals.map((g, i) => {
    const goal = g.label || t('goal.defaultLabel', { n: i + 1 })
    return {
      id: g.id,
      reached: g.reached,
      title:
        g.shareMs > 0
          ? t('top.todayGoal', {
              goal,
              done: fmt.duration(props.doneMs),
              share: fmt.duration(g.shareMs),
            })
          : t('top.todayGoalNothingDue', { goal }),
    }
  }),
)
const summary = computed(() =>
  t('top.todayGoals', {
    done: props.goals.filter((g) => g.reached).length,
    total: props.goals.length,
  }),
)
</script>

<template>
  <span class="dots" role="img" :aria-label="summary" data-test="today-goals">
    <span
      v-for="d in dots"
      :key="d.id"
      class="dot"
      :class="{ reached: d.reached }"
      :title="d.title"
      data-test="today-goal"
    />
  </span>
</template>

<style scoped>
.dots {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
/* hollow: a ring pressed slightly into the surface */
.dot {
  width: 10px;
  height: 10px;
  border-radius: 50%;
  border: 1.5px solid var(--text-muted);
  box-shadow: inset 0 1px 1px color-mix(in srgb, black 25%, transparent);
  opacity: 0.7;
}
/* filled: a small lit bead, light from above */
.dot.reached {
  border-color: var(--primary);
  background: radial-gradient(
    circle at 35% 30%,
    color-mix(in srgb, var(--primary), white 45%),
    var(--primary) 60%
  );
  box-shadow: 0 1px 2px color-mix(in srgb, black 35%, transparent);
  opacity: 1;
}
</style>
