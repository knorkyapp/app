<script setup lang="ts">
import StopIcon from '@/components/icons/StopIcon.vue'
import AppTooltip from '@/components/ui/AppTooltip.vue'
import BaseButton from '@/components/ui/BaseButton.vue'

// The play/stop strip leading a task card: softly-rounded neutral glyphs.
defineOptions({ inheritAttrs: false }) // the button is inside the tooltip: attributes go to it
defineProps<{ running: boolean; title: string }>()
const emit = defineEmits<{ start: []; stop: [] }>()
</script>

<template>
  <AppTooltip v-if="running" :label="$t('top.stopTimer')">
    <BaseButton
      variant="plain"
      class="lane transport stop running"
      data-test="stop"
      v-bind="$attrs"
      :aria-label="$t('top.stopTimerFor', { title })"
      @click="emit('stop')"
    >
      <StopIcon :size="24" />
    </BaseButton>
  </AppTooltip>
  <AppTooltip v-else :label="$t('tasks.startTimer')">
    <BaseButton
      variant="plain"
      class="lane transport start"
      data-test="start"
      v-bind="$attrs"
      :aria-label="$t('tasks.startTimerFor', { title })"
      @click="emit('start')"
    >
      <svg class="glyph" viewBox="0 0 24 24" aria-hidden="true">
        <polygon
          points="9,6.5 17.5,12 9,17.5"
          stroke="currentColor"
          stroke-width="2.4"
          stroke-linejoin="round"
        />
      </svg>
    </BaseButton>
  </AppTooltip>
</template>

<style scoped src="./lane.css"></style>
<style scoped>
.transport {
  color: var(--text);
}
.transport::after {
  right: 0;
}
.glyph {
  width: 18px;
  height: 18px;
  fill: currentColor; /* solid play/stop with gently rounded corners */
}
/* the card stays on its plain surface while a lane is hovered, so this wash is
   the only thing that lights up */
.transport:hover {
  background: color-mix(in srgb, var(--c) 16%, transparent);
}
.transport.running {
  background: color-mix(in srgb, var(--primary) 12%, var(--surface));
  color: var(--primary);
}
</style>
