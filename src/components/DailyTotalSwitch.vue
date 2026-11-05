<script setup lang="ts">
import { ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

// The small switch beside a workspace in the day's breakdown. On: its work counts
// in the day's total. It moves at once and goes back to what is saved when the
// save ends, so a failed one undoes itself. A click during a save is ignored.
const props = defineProps<{ id: string; name: string; checked: boolean; saving: boolean }>()
const emit = defineEmits<{ change: [checked: boolean] }>()
const { t } = useI18n()

const shown = ref(props.checked)
watch(
  () => [props.checked, props.saving],
  () => {
    if (!props.saving) shown.value = props.checked
  },
)

function onChange(event: Event) {
  const box = event.target as HTMLInputElement
  if (props.saving) {
    box.checked = shown.value
    return
  }
  shown.value = box.checked
  emit('change', box.checked)
}
</script>

<template>
  <label class="switch" :title="t('top.inDailyTotal')">
    <input
      type="checkbox"
      role="switch"
      :name="`in-daily-total-${id}`"
      autocomplete="off"
      data-test="today-total-switch"
      :checked="shown"
      :aria-busy="saving"
      :aria-label="`${t('top.inDailyTotal')}: ${name}`"
      @change="onChange"
    />
  </label>
</template>

<style scoped>
/* the padding makes a bigger target than the small track it surrounds */
.switch {
  flex: 0 0 auto;
  display: inline-flex;
  padding: var(--space-1);
  cursor: pointer;
}
input {
  appearance: none;
  position: relative;
  width: 24px;
  height: 14px;
  margin: 0;
  border-radius: 999px;
  background: color-mix(in srgb, var(--text-muted) 45%, transparent);
  cursor: pointer;
  transition: background 0.12s ease;
}
input::before {
  content: '';
  position: absolute;
  top: 2px;
  left: 2px;
  width: 10px;
  height: 10px;
  border-radius: 50%;
  background: var(--surface);
  transition: transform 0.12s ease;
}
input:checked {
  background: var(--primary);
}
input:checked::before {
  transform: translateX(10px);
}
input:focus-visible {
  outline: 2px solid var(--primary);
  outline-offset: 2px;
}
</style>
