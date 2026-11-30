<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { Briefcase, Coffee, Square, TimerReset } from '@lucide/vue'
import { DialogTitle } from 'reka-ui'
import AppDialog from '@/components/ui/AppDialog.vue'
import { useFormat } from '@/composables/useFormat'
import { useSettingsStore } from '@/stores/settings'
import { dayWord, LONG_AWAY_SECONDS } from '@/composables/idle'
import BaseButton from '@/components/ui/BaseButton.vue'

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
const emit = defineEmits<{ worked: []; away: []; notWorking: [] }>()

const { t } = useI18n()
const fmt = useFormat()
const settings = useSettingsStore()

const choices = ref<HTMLElement | null>(null)
// the cursor starts on the suggested answer
const firstFocus = () => choices.value?.querySelector<HTMLElement>('.choice:not(.muted)')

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

type Answer = 'worked' | 'away' | 'notWorking'
// Hours away is most likely the end of the day; a shorter spell, a moment
// away from the desk.
const suggested = computed<Answer>(() =>
  props.awaySeconds >= LONG_AWAY_SECONDS ? 'notWorking' : 'away',
)

// Each answer has its own icon and colour, so they read apart at a glance;
// "didn't work" is a square, as a stop is everywhere in the app. "Stepped away"
// becomes "took a break" with breaks switched on, as it then saves one; only
// then does it get the coffee cup, which would otherwise promise a break.
// Without breaks it is a timer with a reset arrow: the away time is dropped.
const answers = computed(() => {
  const named = { duration: awayLabel.value, time: fmt.time(props.idleStartIso) }
  const breaks = settings.breaksEnabled
  return [
    {
      id: 'worked',
      icon: Briefcase,
      label: t('idle.worked'),
      result: t('idle.workedResult', named, timers.value),
    },
    {
      id: 'away',
      icon: breaks ? Coffee : TimerReset,
      label: t(breaks ? 'idle.took' : 'idle.wasAway'),
      result: t(breaks ? 'idle.breakResult' : 'idle.awayResult', named, timers.value),
    },
    {
      id: 'notWorking',
      icon: Square,
      label: t('idle.notWorking'),
      result: t('idle.notWorkingResult', named, timers.value),
    },
  ] as const
})

function answer(id: Answer) {
  if (id === 'worked') emit('worked')
  else if (id === 'away') emit('away')
  else emit('notWorking')
}
</script>

<template>
  <!-- no `close`: Escape and the backdrop do not answer the question for the user -->
  <AppDialog max-width="440px" :initial-focus="firstFocus">
    <DialogTitle as="h2">{{ $t(title) }}</DialogTitle>
    <div class="facts">
      <p class="period" data-test="idle-period">
        {{ period }} · <strong>{{ awayLabel }}</strong>
      </p>
      <p v-if="tasksLabel" class="tasks" data-test="idle-tasks">
        {{ $t('idle.timerFor', { tasks: tasksLabel }) }}
      </p>
    </div>
    <p class="question">{{ $t('idle.question') }}</p>
    <div ref="choices" class="choices">
      <BaseButton
        v-for="a in answers"
        :key="a.id"
        variant="plain"
        class="choice"
        :class="[`tone-${a.id}`, { muted: a.id !== suggested }]"
        :data-test="`idle-${a.id}`"
        @click="answer(a.id)"
      >
        <component :is="a.icon" class="choice-icon" :size="18" aria-hidden="true" />
        <span class="choice-text">
          <span class="choice-label">{{ a.label }}</span>
          <span class="choice-result" data-test="idle-result">{{ a.result }}</span>
        </span>
      </BaseButton>
    </div>
  </AppDialog>
</template>

<style scoped>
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
.choice.muted {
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
