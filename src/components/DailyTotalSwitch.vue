<script setup lang="ts">
import { ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { SwitchRoot, SwitchThumb } from 'reka-ui'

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

function onChange(next: boolean) {
  if (props.saving) return
  shown.value = next
  emit('change', next)
}
</script>

<template>
  <SwitchRoot
    class="switch"
    :model-value="shown"
    :name="`in-daily-total-${id}`"
    :title="t('top.inDailyTotal')"
    :aria-label="`${t('top.inDailyTotal')}: ${name}`"
    :aria-busy="saving"
    data-test="today-total-switch"
    @update:model-value="onChange"
  >
    <SwitchThumb class="thumb" />
  </SwitchRoot>
</template>

<style scoped>
.switch {
  position: relative;
  flex: 0 0 auto;
  width: 24px;
  height: 14px;
  padding: 0;
  border: none;
  border-radius: 999px;
  background: color-mix(in srgb, var(--text-muted) 45%, transparent);
  cursor: pointer;
  transition: background 0.12s ease;
}
/* a bigger target than the small track it surrounds */
.switch::after {
  content: '';
  position: absolute;
  inset: calc(-1 * var(--space-1));
}
.switch[data-state='checked'] {
  background: var(--primary);
}
.switch:focus-visible {
  outline: 2px solid var(--primary);
  outline-offset: 2px;
}
.thumb {
  display: block;
  width: 10px;
  height: 10px;
  margin-left: 2px;
  border-radius: 50%;
  background: var(--surface);
  transition: transform 0.12s ease;
}
.thumb[data-state='checked'] {
  transform: translateX(10px);
}
</style>
