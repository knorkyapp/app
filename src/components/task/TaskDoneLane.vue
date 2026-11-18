<script setup lang="ts">
import { Check, RotateCcw } from '@lucide/vue'
import AppTooltip from '@/components/ui/AppTooltip.vue'
import BaseButton from '@/components/ui/BaseButton.vue'

// The done strip trailing a task card: the transport's mirror, a full-height
// lane, so the whole strip is the target, not just the glyph. `leaving` is the
// hold after a click (see TaskCard): the lane lights up and the tick pops.
defineProps<{ done: boolean; leaving: boolean }>()
const emit = defineEmits<{ click: [] }>()
</script>

<template>
  <AppTooltip :label="done ? $t('tasks.markNotDone') : $t('tasks.markDone')">
    <BaseButton
      variant="plain"
      class="lane done-lane"
      :class="{ leaving }"
      data-test="done"
      :aria-label="done ? $t('tasks.markNotDone') : $t('tasks.markDone')"
      :aria-pressed="leaving"
      @click="emit('click')"
    >
      <component :is="done ? RotateCcw : Check" :size="16" />
    </BaseButton>
  </AppTooltip>
</template>

<style scoped src="./lane.css"></style>
<style scoped>
.done-lane {
  color: var(--text-muted);
}
.done-lane::after {
  left: 0;
}
.done-lane:hover,
.done-lane.leaving {
  background: color-mix(in srgb, var(--success) 16%, transparent);
  color: var(--success);
}
/* The glyph (not the lane — its border must stay) is faded rather than hidden
   until the row is hovered: a ghosted check still tells a first-time user the
   control is there. The card lifts it (TaskCard). */
.done-lane svg {
  opacity: 0.45;
  transition: opacity 0.12s ease;
}
.done-lane.leaving svg {
  opacity: 1;
  animation: tick-pop 0.3s cubic-bezier(0.34, 1.56, 0.64, 1);
}
@keyframes tick-pop {
  0% {
    transform: scale(0.6);
  }
  60% {
    transform: scale(1.25);
  }
  100% {
    transform: scale(1);
  }
}
@media (prefers-reduced-motion: reduce) {
  .done-lane.leaving svg {
    animation: none;
  }
}
</style>
