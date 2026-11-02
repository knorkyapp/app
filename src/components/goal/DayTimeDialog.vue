<script setup lang="ts">
import { computed, ref } from 'vue'
import { useSettingsStore } from '@/stores/settings'
import { DialogTitle } from 'reka-ui'
import DurationInput from '@/components/DurationInput.vue'
import AppDialog from '@/components/ui/AppDialog.vue'

// A day's own time in the month plan: how long the user wants to work on it.
// The rest of the month's goal is spread over the other working days.
// "Automatic" takes the own time away again.
const props = defineProps<{
  /** The day, YYYY-MM-DD, local. */
  dateKey: string
  /** Its own time now, in minutes; null when the plan spreads the goal over it. */
  ownMinutes: number | null
  /** What the plan asks of the day now, in ms, the field's starting value;
   *  null for a day off. */
  planMs: number | null
}>()
const emit = defineEmits<{ save: [minutes: number | null]; cancel: [] }>()

const MAX_MS = 24 * 3_600_000
const settings = useSettingsStore()

const form = ref<HTMLFormElement | null>(null)
const ms = ref<number | null>(props.ownMinutes === null ? props.planMs : props.ownMinutes * 60_000)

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
        <div class="actions">
          <button
            v-if="ownMinutes !== null"
            type="button"
            class="secondary auto"
            data-test="day-time-auto"
            @click="emit('save', null)"
          >
            {{ $t('goal.dayTimeAuto') }}
          </button>
          <button
            type="button"
            class="secondary"
            data-test="day-time-cancel"
            @click="emit('cancel')"
          >
            {{ $t('common.cancel') }}
          </button>
          <button type="submit" :disabled="ms === null" data-test="day-time-save">
            {{ $t('common.save') }}
          </button>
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
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: var(--space-2);
}
/* the way back to the plan's own spread stands apart from cancel and save */
.actions .auto {
  margin-right: auto;
}
</style>
