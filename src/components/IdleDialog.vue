<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { Briefcase, Coffee, Square } from '@lucide/vue'
import { useFormat } from '@/composables/useFormat'
import { useSettingsStore } from '@/stores/settings'
import { dayWord, LONG_AWAY_SECONDS } from '@/composables/idle'

// Asks what the user did while away, not what the app should do: each answer
// names what happened, and the line under it says what that does to the timer.
const props = withDefaults(
  defineProps<{
    awaySeconds: number
    idleStartIso: string
    returnedIso: string
    reason?: 'idle' | 'closed'
    taskTitles?: string[]
  }>(),
  { reason: 'idle', taskTitles: () => [] },
)
const emit = defineEmits<{ worked: []; break: []; notWorking: [] }>()

const { t } = useI18n()
const fmt = useFormat()
const settings = useSettingsStore()

const awayLabel = computed(() => fmt.duration(props.awaySeconds * 1000))
const title = computed(() => (props.reason === 'closed' ? 'idle.closedTitle' : 'idle.away'))

// "yesterday 23:30 – today 11:10": the day of each end, then its clock time;
// "today 09:30 – 10:00" names a day both ends share once.
const period = computed(() => {
  const now = Date.parse(props.returnedIso)
  const day = (iso: string) => dayWord(Date.parse(iso), now, settings.locale)
  const from = `${day(props.idleStartIso)} ${fmt.time(props.idleStartIso)}`
  const toDay =
    day(props.returnedIso) === day(props.idleStartIso) ? '' : `${day(props.returnedIso)} `
  return `${from} – ${toDay}${fmt.time(props.returnedIso)}`
})

const tasksLabel = computed(() => {
  const [first, ...rest] = props.taskTitles
  if (rest.length === 0) return first
  return t('idle.moreTasks', { title: first, count: rest.length })
})

// Plural forms in the result lines: "the timer" or "the timers".
const timers = computed(() => Math.max(1, props.taskTitles.length))

type Answer = 'worked' | 'break' | 'notWorking'
// Hours away is most likely the end of the day; a shorter spell, a break.
// Without breaks, neither other answer fits a short spell better: none is
// suggested.
const suggested = computed<Answer | null>(() => {
  if (props.awaySeconds >= LONG_AWAY_SECONDS) return 'notWorking'
  return settings.breaksEnabled ? 'break' : null
})

// Each answer has its own icon and colour, so they read apart at a glance;
// "didn't work" is a square, as a stop is everywhere in the app.
const answers = computed(() => {
  const named = { duration: awayLabel.value, time: fmt.time(props.idleStartIso) }
  const all = [
    {
      id: 'worked',
      icon: Briefcase,
      label: t('idle.worked'),
      result: t('idle.workedResult', named, timers.value),
    },
    {
      id: 'break',
      icon: Coffee,
      label: t('idle.took'),
      result: t('idle.breakResult', named, timers.value),
    },
    {
      id: 'notWorking',
      icon: Square,
      label: t('idle.notWorking'),
      result: t('idle.notWorkingResult', named, timers.value),
    },
  ] as const
  return all.filter((a) => a.id !== 'break' || settings.breaksEnabled)
})

function answer(id: Answer) {
  if (id === 'worked') emit('worked')
  else if (id === 'break') emit('break')
  else emit('notWorking')
}
</script>

<template>
  <div class="overlay">
    <div class="dialog card stack" role="dialog" aria-modal="true" aria-labelledby="idle-title">
      <h2 id="idle-title">{{ $t(title) }}</h2>
      <div class="facts">
        <p class="period" data-test="idle-period">
          {{ period }} · <strong>{{ awayLabel }}</strong>
        </p>
        <p v-if="tasksLabel" class="tasks" data-test="idle-tasks">
          {{ $t('idle.timerFor', { tasks: tasksLabel }) }}
        </p>
      </div>
      <p class="question">{{ $t('idle.question') }}</p>
      <div class="choices">
        <button
          v-for="a in answers"
          :key="a.id"
          type="button"
          class="choice"
          :class="[`tone-${a.id}`, { secondary: a.id !== suggested }]"
          :data-test="`idle-${a.id}`"
          @click="answer(a.id)"
        >
          <component :is="a.icon" class="choice-icon" :size="18" aria-hidden="true" />
          <span class="choice-text">
            <span class="choice-label">{{ a.label }}</span>
            <span class="choice-result" data-test="idle-result">{{ a.result }}</span>
          </span>
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.overlay {
  position: fixed;
  inset: 0;
  background: rgba(20, 28, 44, 0.45);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 50;
}
.dialog {
  max-width: 440px;
  width: calc(100% - var(--space-8));
}
.facts p {
  margin: 0;
}
.period {
  font-variant-numeric: tabular-nums;
}
/* the day word is lower case mid-sentence; this line starts with it */
.period::first-letter {
  text-transform: uppercase;
}
.tasks {
  color: var(--text-muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.question {
  margin: 0;
  font-weight: 600;
}
.choices {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}
/* Each answer is tinted in its own colour; the suggested one more strongly,
   with a border in that colour. The text stays the normal text colour. */
.choice {
  --tone: var(--primary);
  display: flex;
  align-items: flex-start;
  gap: var(--space-3);
  text-align: left;
  line-height: 1.25;
  color: var(--text);
  background: color-mix(in srgb, var(--tone) 22%, var(--surface));
  border-color: var(--tone);
}
.choice.secondary {
  background: color-mix(in srgb, var(--tone) 9%, var(--surface));
  border-color: color-mix(in srgb, var(--tone) 35%, var(--surface));
}
.choice:hover {
  filter: none;
  background: color-mix(in srgb, var(--tone) 30%, var(--surface));
}
.tone-worked {
  --tone: var(--success);
}
.tone-notWorking {
  --tone: var(--danger);
}
.choice-icon {
  flex: none;
  margin-top: 1px;
  color: var(--tone);
}
.choice-text {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}
.choice-label {
  font-weight: 700;
}
.choice-result {
  font-size: 0.8rem;
  opacity: 0.8;
  white-space: normal;
}
</style>
