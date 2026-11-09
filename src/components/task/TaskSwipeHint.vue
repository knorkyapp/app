<script setup lang="ts">
import { Check, Plus, RotateCcw } from '@lucide/vue'

// What a swipe on a task card will do, in the strip the card's content uncovers
// as it slides (--swipe-x, see cardSwipe.css): the done lane's tick (or reopen)
// on the left for a swipe right, the track-alongside plus on the right for a
// swipe left. Decorative — the swipes are shortcuts for those two buttons,
// which carry the labels.
withDefaults(defineProps<{ done: boolean; alongside?: boolean }>(), { alongside: true })
</script>

<template>
  <div class="swipe-hint done" aria-hidden="true">
    <component :is="done ? RotateCcw : Check" :size="16" />
  </div>
  <div v-if="alongside" class="swipe-hint alongside" aria-hidden="true">
    <Plus :size="16" />
  </div>
</template>

<style scoped>
.swipe-hint {
  position: absolute;
  top: 0;
  bottom: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  pointer-events: none;
}
.swipe-hint.done {
  left: 0;
  width: max(var(--swipe-x), 0px);
  background: color-mix(in srgb, var(--success) 16%, transparent);
  color: var(--success);
}
.swipe-hint.alongside {
  right: 0;
  width: max(-1 * var(--swipe-x), 0px);
  background: var(--primary-soft);
  color: var(--primary);
}
</style>
