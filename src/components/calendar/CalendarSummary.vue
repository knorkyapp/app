<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useFormat } from '@/composables/useFormat'
import { useProjectsStore } from '@/stores/projects'
import type { RangeSummary } from '@/utils/calendarSummary'
import BaseButton from '@/components/ui/BaseButton.vue'

// What the week, day or month on the calendar adds up to: the time worked,
// against the goal when the calendar shows one client with a goal, the money
// it earned, and how it split over the projects. The split's colours are the
// projects' own, the same as on the edges of the calendar's blocks, so it
// also says what those mean. The money stays blurred until it is clicked:
// the calendar is often on screen with someone looking over a shoulder.
const props = defineProps<{
  summary: RangeSummary
  view: string
  /** what the shown range should reach, when the calendar has a goal for it */
  goalMs?: number | null
}>()

const { t } = useI18n()
const fmt = useFormat()
const projects = useProjectsStore()

const showEarned = ref(false)
const earnedText = computed(() =>
  props.summary.earned.map((e) => fmt.money(e.cents, e.currency)).join(' · '),
)
/** Hidden, the amount is not on the page at all: dots of its length, blurred,
 *  so the button's only words are its name ("Show the amount"). */
const earnedShown = computed(() =>
  showEarned.value ? earnedText.value : earnedText.value.replace(/\S/g, '•'),
)

/** Projects named one by one; the rest share a slot. */
const NAMED = 5

const label = computed(() =>
  props.view === 'day'
    ? t('calendar.summaryDay')
    : props.view === 'month'
      ? t('calendar.summaryMonth')
      : t('calendar.summaryWeek'),
)

const goalFrac = computed(() =>
  props.goalMs ? Math.min(1, props.summary.ms / props.goalMs) : null,
)

const shares = computed(() => {
  const total = props.summary.ms
  if (total <= 0) return []
  const list = props.summary.projects
  const named = list.slice(0, list.length > NAMED ? NAMED - 1 : NAMED).map((p) => {
    const project = projects.lookup.get(p.projectId)
    return {
      key: p.projectId,
      name: project?.name ?? t('common.unnamedProject'),
      color: project?.color,
      ms: p.ms,
    }
  })
  const restMs = list.slice(named.length).reduce((sum, p) => sum + p.ms, 0)
  if (restMs > 0)
    named.push({ key: 'rest', name: t('calendar.otherProjects'), color: undefined, ms: restMs })
  return named.map((s) => ({ ...s, pct: (s.ms / total) * 100 }))
})
</script>

<template>
  <section class="cal-summary" data-test="calendar-summary">
    <div class="figures">
      <div class="figure">
        <span class="label muted">{{ label }}</span>
        <span class="value" data-test="summary-total">
          {{ fmt.duration(summary.ms) }}
          <span v-if="goalMs" class="goal muted" data-test="summary-goal">{{
            t('calendar.ofGoal', { goal: fmt.duration(goalMs) })
          }}</span>
        </span>
        <span v-if="goalFrac !== null" class="goal-bar" aria-hidden="true">
          <span :style="{ width: `${goalFrac * 100}%` }" />
        </span>
      </div>
      <div v-if="summary.earned.length" class="figure">
        <span class="label muted">{{ t('calendar.earned') }}</span>
        <BaseButton
          variant="plain"
          class="value earned"
          :class="{ hidden: !showEarned }"
          :aria-pressed="showEarned"
          :aria-label="showEarned ? undefined : t('calendar.showEarned')"
          :title="showEarned ? t('calendar.hideEarned') : t('calendar.showEarned')"
          data-test="summary-earned"
          @click="showEarned = !showEarned"
        >
          <span :aria-hidden="!showEarned">{{ earnedShown }}</span>
        </BaseButton>
      </div>
    </div>

    <div v-if="shares.length" class="split">
      <div class="split-bar" aria-hidden="true">
        <span
          v-for="s in shares"
          :key="s.key"
          :style="{ width: `${s.pct}%`, '--share-color': s.color }"
          :title="`${s.name} · ${fmt.duration(s.ms)}`"
        />
      </div>
      <ul class="legend">
        <li
          v-for="s in shares"
          :key="s.key"
          :style="{ '--share-color': s.color }"
          data-test="summary-project"
        >
          <span class="dot" aria-hidden="true" />
          <span class="name">{{ s.name }}</span>
          <span class="ms muted">{{ fmt.duration(s.ms) }}</span>
        </li>
      </ul>
    </div>
  </section>
</template>

<style scoped>
.cal-summary {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-3) var(--space-6);
}
.figures {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-3) var(--space-6);
}
.figure {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}
.label {
  font-size: 0.75rem;
}
.value {
  font-size: 1.15rem;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.earned {
  padding: 0;
  border: none;
  background: none;
  color: var(--text);
  font: inherit;
  font-size: 1.15rem;
  font-weight: 600;
  text-align: left;
  cursor: pointer;
}
.earned:hover {
  filter: none;
}
.earned span {
  transition: filter 0.15s;
}
.earned.hidden span {
  filter: blur(7px);
  user-select: none;
}
.goal {
  font-size: 0.85rem;
  font-weight: 400;
}
.goal-bar {
  display: block;
  height: 4px;
  margin-top: 2px;
  border-radius: 2px;
  background: color-mix(in srgb, var(--text) 10%, transparent);
  overflow: hidden;
}
.goal-bar span {
  display: block;
  height: 100%;
  background: var(--primary);
}
.split {
  flex: 1 1 280px;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}
.split-bar {
  display: flex;
  height: 8px;
  border-radius: 4px;
  overflow: hidden;
  gap: 2px;
}
.split-bar span {
  min-width: 2px;
  background: var(--share-color, var(--text-muted));
}
.legend {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1) var(--space-3);
  margin: 0;
  padding: 0;
  list-style: none;
  font-size: 0.78rem;
}
.legend li {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  max-width: 100%;
}
.dot {
  flex: none;
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--share-color, var(--text-muted));
}
.name {
  min-width: 0;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.ms {
  flex: none;
  font-variant-numeric: tabular-nums;
}
</style>
