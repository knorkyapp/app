<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { getRepository } from '@/storage'
import { useToastsStore } from '@/stores/toasts'
import { localDateKey } from '@/utils/contributions'
import { manualEntryRange } from '@/utils/manualEntry'
import DurationInput from '@/components/DurationInput.vue'
import { clockNow } from '@/utils/clock'
import { usePlanStore } from '@/stores/plan'
import BaseButton from '@/components/ui/BaseButton.vue'

// Time worked without the timer, added for any day: the day and how long.
// Where on that day's clock it lands is manualEntryRange's call.
const props = defineProps<{ taskId: string }>()
const emit = defineEmits<{ added: []; cancel: [] }>()

const { t } = useI18n()
const toasts = useToastsStore()
const plan = usePlanStore()
const day = ref(localDateKey(new Date(clockNow())))
const duration = ref<number | null>(null) // DurationInput says what is wrong while null
const saving = ref(false)

const range = computed(() =>
  duration.value === null ? null : manualEntryRange(day.value, duration.value, clockNow()),
)

async function add() {
  const r = range.value
  if (saving.value || !r) return
  if (!plan.allows(() => plan.guardTask(props.taskId))) return
  saving.value = true
  try {
    const repo = await getRepository()
    await repo.createEntry({ taskId: props.taskId, ...r })
    emit('added')
  } catch (e) {
    toasts.show({ message: t('taskInfo.addTimeFailed', { message: (e as Error).message }) })
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <!-- eslint-disable-next-line vuejs-accessibility/no-static-element-interactions -- Escape cancels the form; the form also has its own cancel button -->
  <form
    class="add-time"
    data-test="add-time-form"
    @submit.prevent="add"
    @keydown.escape.stop.prevent="emit('cancel')"
  >
    <label class="field">
      <span class="lbl">{{ $t('taskInfo.addTimeDay') }}</span>
      <input v-model="day" type="date" required data-test="add-time-day" />
    </label>
    <DurationInput
      v-model="duration"
      :label="$t('taskInfo.addTimeDuration')"
      :allow-zero="false"
      autofocus
    />
    <div class="actions">
      <BaseButton data-test="add-time-cancel" @click="emit('cancel')">
        {{ $t('common.cancel') }}
      </BaseButton>
      <BaseButton
        variant="primary"
        type="submit"
        :disabled="saving || !range"
        data-test="add-time-save"
      >
        {{ $t('taskInfo.addTime') }}
      </BaseButton>
    </div>
  </form>
</template>

<style scoped>
.add-time {
  display: grid;
  /* side by side where they fit, stacked on a phone */
  grid-template-columns: repeat(auto-fit, minmax(12rem, 1fr));
  gap: var(--space-2) var(--space-3);
  padding: var(--space-3);
  background: var(--bg);
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
}
.field {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  min-width: 0;
}
.lbl {
  font-size: 0.78rem;
  color: var(--text-muted);
}
.field input {
  width: 100%;
  min-width: 0;
  font-variant-numeric: tabular-nums;
}
.actions {
  grid-column: 1 / -1;
  display: flex;
  justify-content: flex-end;
  gap: var(--space-2);
}
</style>
