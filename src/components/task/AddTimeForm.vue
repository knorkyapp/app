<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { getRepository } from '@/storage'
import { useToastsStore } from '@/stores/toasts'
import { localDateKey } from '@/utils/contributions'
import { parseDurationInput } from '@/utils/duration'
import { manualEntryRange } from '@/utils/manualEntry'
import { vFocusEnd } from '@/utils/textarea'

// Time worked without the timer, added for any day: the day and how long.
// Where on that day's clock it lands is manualEntryRange's call.
const props = defineProps<{ taskId: string }>()
const emit = defineEmits<{ added: []; cancel: [] }>()

const { t } = useI18n()
const toasts = useToastsStore()
const day = ref(localDateKey(new Date()))
const duration = ref('')
const invalid = ref(false)
const saving = ref(false)

const range = computed(() => {
  const ms = parseDurationInput(duration.value)
  return ms === null ? null : manualEntryRange(day.value, ms, Date.now())
})

async function add() {
  if (saving.value) return
  const r = range.value
  if (!r) {
    invalid.value = true
    return
  }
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
  <form
    class="add-time"
    data-test="add-time-form"
    @submit.prevent="add"
    @keyup.escape="emit('cancel')"
  >
    <label class="field">
      <span class="lbl">{{ $t('taskInfo.addTimeDay') }}</span>
      <input v-model="day" type="date" required data-test="add-time-day" />
    </label>
    <label class="field">
      <span class="lbl">{{ $t('taskInfo.addTimeDuration') }}</span>
      <input
        v-model="duration"
        v-focus-end
        type="text"
        :class="{ invalid }"
        :placeholder="$t('taskInfo.addTimeHint')"
        :aria-invalid="invalid"
        data-test="add-time-duration"
        @input="invalid = false"
      />
    </label>
    <p v-if="invalid" class="error" role="alert" data-test="add-time-invalid">
      {{ $t('taskInfo.addTimeInvalid') }}
    </p>
    <div class="actions">
      <button type="button" class="secondary" data-test="add-time-cancel" @click="emit('cancel')">
        {{ $t('common.cancel') }}
      </button>
      <button type="submit" :disabled="saving" data-test="add-time-save">
        {{ $t('taskInfo.addTime') }}
      </button>
    </div>
  </form>
</template>

<style scoped>
.add-time {
  display: grid;
  grid-template-columns: 1fr 1fr;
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
.field input.invalid {
  border-color: var(--danger);
}
.error {
  grid-column: 1 / -1;
  margin: 0;
  font-size: 0.8rem;
  color: var(--danger);
}
.actions {
  grid-column: 1 / -1;
  display: flex;
  justify-content: flex-end;
  gap: var(--space-2);
}
</style>
