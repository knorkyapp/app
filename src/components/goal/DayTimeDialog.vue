<script setup lang="ts">
import { computed, ref } from 'vue'
import { useSettingsStore } from '@/stores/settings'
import { DialogTitle } from 'reka-ui'
import { useFormat } from '@/composables/useFormat'
import DurationInput from '@/components/DurationInput.vue'
import AppDialog from '@/components/ui/AppDialog.vue'
import DurationStepSlider from './DurationStepSlider.vue'
import BaseButton from '@/components/ui/BaseButton.vue'

// A day's own time in the month plan: how long the user wants to work on it.
// The rest of the month's goal is spread over the other working days.
// "Automatic" takes the own time away again. The time is the whole day's;
// what is already tracked on it shows below, with what that leaves to work.
const props = defineProps<{
  /** The day, YYYY-MM-DD, local. */
  dateKey: string
  /** Its own time now, in minutes; null when the plan spreads the goal over it. */
  ownMinutes: number | null
  /** The day's whole share now, in ms, the field's starting value; null
   *  for a day off. */
  startMs: number | null
  /** What is already tracked on the day, in ms. */
  trackedMs: number
  /** The day is over: nothing is left to work on it. */
  isPast: boolean
}>()
const emit = defineEmits<{ save: [minutes: number | null]; cancel: [] }>()

const MAX_MS = 24 * 3_600_000
const settings = useSettingsStore()
const fmt = useFormat()

const form = ref<HTMLFormElement | null>(null)
const ms = ref<number | null>(props.ownMinutes === null ? props.startMs : props.ownMinutes * 60_000)

// a working day is rarely longer than 12 h; a longer time widens the track,
// with an hour to spare so the knob is not stuck at its end
const HOUR = 3_600_000
const trackMs = computed(() =>
  Math.min(MAX_MS, Math.max(12 * HOUR, Math.ceil((ms.value ?? 0) / HOUR) * HOUR + HOUR)),
)

// what the day still asks once its tracked time is taken off; shown only for
// a day that has time on it, where the two can differ
const leftMs = computed(() => (ms.value === null ? null : Math.max(0, ms.value - props.trackedMs)))

const title = computed(() =>
  new Intl.DateTimeFormat(settings.locale, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  }).format(new Date(`${props.dateKey}T00:00`)),
)

function save() {
  if (ms.value === null) return
  emit('save', Math.round(ms.value / 60_000))
}
</script>

<template>
  <Teleport to="body">
    <AppDialog
      max-width="380px"
      overlay-test="day-time-overlay"
      :initial-focus="() => form?.querySelector('input')"
      @close="emit('cancel')"
    >
      <form ref="form" class="stack" data-test="day-time-dialog" @submit.prevent="save">
        <DialogTitle as="h2">{{ title }}</DialogTitle>
        <p class="muted">{{ $t('goal.dayTimeIntro') }}</p>
        <DurationInput
          v-model="ms"
          :label="$t('goal.dayTimeLabel')"
          :allow-zero="false"
          :max-ms="MAX_MS"
          autofocus
        />
        <DurationStepSlider
          v-model="ms"
          :track-ms="trackMs"
          :limit-ms="MAX_MS"
          :label="$t('goal.dayTimeSlider')"
        />
        <dl v-if="trackedMs > 0" class="tally" data-test="day-time-tally">
          <div>
            <dt>{{ $t('goal.dayTimeTracked') }}</dt>
            <dd data-test="day-time-tracked">{{ fmt.duration(trackedMs) }}</dd>
          </div>
          <div v-if="!isPast" class="left">
            <dt>{{ $t('goal.dayTimeLeft') }}</dt>
            <dd data-test="day-time-left">{{ leftMs === null ? '–' : fmt.duration(leftMs) }}</dd>
          </div>
        </dl>
        <div class="actions">
          <BaseButton
            v-if="ownMinutes !== null"
            class="auto"
            data-test="day-time-auto"
            @click="emit('save', null)"
          >
            {{ $t('goal.dayTimeAuto') }}
          </BaseButton>
          <BaseButton data-test="day-time-cancel" @click="emit('cancel')">
            {{ $t('common.cancel') }}
          </BaseButton>
          <BaseButton
            variant="primary"
            type="submit"
            :disabled="ms === null"
            data-test="day-time-save"
          >
            {{ $t('common.save') }}
          </BaseButton>
        </div>
      </form>
    </AppDialog>
  </Teleport>
</template>

<style scoped>
h2 {
  margin: 0;
}
.actions {
  margin-top: var(--space-1);
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: var(--space-2);
}
/* tracked so far, then what that leaves: the second is the answer */
.tally {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  margin: 0;
  padding: var(--space-2) var(--space-3);
  border-radius: var(--radius-sm);
  background: var(--surface-hover);
  font-size: 0.85rem;
}
.tally div {
  display: flex;
  justify-content: space-between;
  gap: var(--space-2);
}
.tally dt {
  color: var(--text-muted);
}
.tally dd {
  margin: 0;
  font-variant-numeric: tabular-nums;
}
.tally .left dt,
.tally .left dd {
  font-weight: 700;
  color: var(--text);
}
/* the way back to the plan's own spread stands apart from cancel and save */
.actions .auto {
  margin-right: auto;
}
</style>
