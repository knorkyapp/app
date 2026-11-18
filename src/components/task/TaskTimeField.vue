<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { Pencil } from '@lucide/vue'
import { useFormat } from '@/composables/useFormat'
import BaseButton from '@/components/ui/BaseButton.vue'

// The headline number of a time tracker in the task details, and the way to
// correct it. The owner opens the editor on `edit`.
const props = defineProps<{ ms: number }>()
const emit = defineEmits<{ edit: [] }>()

const { t } = useI18n()
const fmt = useFormat()

// "Tracked today: 2h 30m" — the visible text is only the duration, and the field
// label above it is not programmatically tied to the control
const label = computed(() => `${t('taskInfo.timeTrackedToday')}: ${fmt.duration(props.ms)}`)
</script>

<template>
  <!-- Click-to-edit here is plain text that lifts on hover, not a box you
       press, like the title above it. The standing pencil is what keeps it
       discoverable without dressing the value up as a button. -->
  <div class="time-field">
    <span class="lbl">{{ $t('taskInfo.timeTrackedToday') }}</span>
    <BaseButton
      variant="plain"
      class="time-control"
      data-test="task-total"
      :title="$t('tasks.editTime')"
      :aria-label="label"
      @click="emit('edit')"
    >
      <span class="time-value">{{ fmt.duration(ms) }}</span>
      <Pencil class="time-pencil" :size="14" />
    </BaseButton>
  </div>
</template>

<style scoped>
/* hugs its content: a full-width box would read as a text input to type into */
.time-field {
  display: flex;
  align-items: center;
  gap: var(--space-2);
}
.lbl {
  font-size: 0.85rem;
  color: var(--text-muted);
}
/* Same shape as the click-to-rename title: transparent border and no fill at
   rest, so it is a value rather than a control; both states share the box model
   so nothing shifts when the tint arrives. */
.time-control {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-1) var(--space-2);
  border: 1px solid transparent;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text);
  font: inherit;
  cursor: pointer;
  transition:
    border-color 0.12s ease,
    background 0.12s ease;
}
.time-control:hover {
  border-color: var(--border);
  background: var(--surface-hover);
  filter: none;
}
.time-value {
  font-size: 1.25rem;
  font-weight: 600;
  line-height: 1.1;
  font-variant-numeric: tabular-nums;
}
/* the pencil stands rather than waiting for a hover — without a box to signal
   it, this is the only thing saying the number can be changed */
.time-pencil {
  flex: none;
  color: var(--text-muted);
}
.time-control:hover .time-pencil {
  color: var(--text);
}
</style>
