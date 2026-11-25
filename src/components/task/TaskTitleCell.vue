<script setup lang="ts">
import { Plus } from '@lucide/vue'
import type { Task } from '@/domain/types'
import { useIsPhone } from '@/composables/useIsPhone'
import TaskMarkButtons from '@/components/task/TaskMarkButtons.vue'
import BaseButton from '@/components/ui/BaseButton.vue'

// The title's place on a task card (the title itself is the slot), with the
// buttons that use it when needed instead of a place of their own in the row:
// - wider screens: the star and the sun float over the title's end while the
//   card is hovered or holds the focus (cardBase.css shows them);
// - a phone: the action strip, opened by the card's ⋯, covers the title with
//   +, the star and the sun, big enough for a thumb.
// Play, the time and the tick never move for either.
const props = defineProps<{
  task: Task
  /** The star is offered here (a timed task: a to-do has its own, on the left). */
  star: boolean
  /** The sun is offered here (not on the My Day page, which has its own). */
  sun: boolean
  /** The phone's strip is open (useCardStrip). */
  stripOpen: boolean
  /** + is offered in the strip: another timer runs, this one does not. */
  alongside: boolean
}>()
const emit = defineEmits<{
  alongside: []
  /** The strip takes the working time's place too: from opening until it has slid away. */
  cover: [on: boolean]
}>()
const isPhone = useIsPhone()
</script>

<template>
  <div class="title-cell">
    <slot />
    <span v-if="!isPhone && (star || sun)" class="hover-marks" data-test="hover-marks">
      <TaskMarkButtons :task="task" :star="star" :sun="sun" />
    </span>
    <Transition
      name="strip"
      @before-enter="emit('cover', true)"
      @after-leave="emit('cover', false)"
    >
      <div
        v-if="isPhone && stripOpen"
        class="strip"
        role="group"
        :aria-label="$t('task.actionsFor', { title: task.title })"
        data-test="card-strip"
      >
        <BaseButton
          v-if="alongside"
          variant="plain"
          class="strip-btn"
          data-test="strip-alongside"
          :aria-label="$t('task.trackAlongside')"
          @click.stop="emit('alongside')"
        >
          <Plus :size="16" />
        </BaseButton>
        <TaskMarkButtons class="strip-marks" :task="props.task" :star="star" :sun="sun" />
      </div>
    </Transition>
  </div>
</template>

<style scoped>
/* takes the title's flexible width; the overlays position against it */
.title-cell {
  position: relative;
  flex: 1 1 0;
  min-width: 0;
  display: flex;
  align-items: stretch;
  align-self: stretch;
}
/* over the title's end, so a long title runs under it instead of the row
   making room (cardBase.css fades the title out there, over whatever colour
   the card has): hidden (not removed) until the card is hovered or focused,
   so Tab still reaches the buttons */
.hover-marks {
  position: absolute;
  right: 0;
  top: 50%;
  transform: translateY(-50%);
  display: flex;
  gap: 2px;
  opacity: 0;
  pointer-events: none;
}
.hover-marks :deep(.mark) {
  background: transparent;
}
/* over the title and the working time (the card hides the time meanwhile, so
   this cell takes its width), the buttons in the middle */
.strip {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: var(--space-3);
  padding: 0 var(--space-2);
  background: var(--surface-hover);
  z-index: 1;
}
/* slides in from the ⋯ it came from */
.strip-enter-active,
.strip-leave-active {
  transition:
    opacity 0.16s ease,
    transform 0.2s cubic-bezier(0.2, 0.8, 0.2, 1);
}
.strip-enter-from,
.strip-leave-to {
  opacity: 0;
  transform: translateX(24px);
}
@media (prefers-reduced-motion: reduce) {
  .strip-enter-active,
  .strip-leave-active {
    transition-duration: 0.01ms;
  }
}
/* round in the strip, the size of the card's other buttons */
.strip-btn,
.strip :deep(.mark) {
  width: 32px;
  height: 32px;
  border-radius: 50%;
  border: 1px solid var(--border);
  background: var(--surface);
  color: var(--text-muted);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0;
}
.strip :deep(.mark.on) {
  color: var(--primary);
  border-color: color-mix(in srgb, var(--primary) 45%, var(--border));
}
</style>
