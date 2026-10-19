<script setup lang="ts">
import { computed } from 'vue'
import { Plus } from '@lucide/vue'

/**
 * The tasks running alongside the one a player shows: one dot each, sitting
 * on the round right end of the pill, clockwise from the top, each with a
 * plus: one more task on top of the one shown. A paused group
 * keeps its dots, hollow, so the user sees what the play button resumes. The parent is the positioned pill and must not clip, since the
 * dots sit on its outline, half outside.
 */
const props = defineProps<{ count: number; paused?: boolean }>()

/** Where each dot sits, in degrees clockwise from the top of the round end.
 *  Five fit, apart, on the desktop's smaller pill; past five the dots stop,
 *  for now. */
const ANGLES = [26, 63, 100, 137, 174]

// The box is the round end's own half circle: as tall as the pill, half as
// wide, with the circle's centre on its left edge. So a point at angle `a`
// sits sin(a) across its width and (1 - cos(a)) / 2 down its height.
const dots = computed(() =>
  ANGLES.slice(0, Math.max(0, props.count)).map((deg) => {
    const a = (deg * Math.PI) / 180
    return { left: `${Math.sin(a) * 100}%`, top: `${((1 - Math.cos(a)) / 2) * 100}%` }
  }),
)
</script>

<template>
  <span
    v-if="dots.length"
    class="dots"
    :class="{ paused }"
    role="img"
    :aria-label="$t(paused ? 'top.pausedCount' : 'top.running', { n: count + 1 })"
    data-test="running-dots"
  >
    <TransitionGroup name="dot">
      <span v-for="(d, i) in dots" :key="i" class="dot" :style="d" data-test="running-dot">
        <Plus :size="7" :stroke-width="4" aria-hidden="true" />
      </span>
    </TransitionGroup>
  </span>
</template>

<style scoped>
.dots {
  position: absolute;
  top: 0;
  right: 0;
  height: 100%;
  aspect-ratio: 1 / 2;
  pointer-events: none;
}
.dot {
  position: absolute;
  box-sizing: border-box;
  display: grid;
  place-items: center;
  width: 10px;
  height: 10px;
  border-radius: 50%;
  border: 1.5px solid var(--primary);
  background: var(--primary);
  color: var(--on-primary);
  transform: translate(-50%, -50%);
  transition:
    background-color 0.2s ease,
    color 0.2s ease;
}
/* paused: the same dots, hollow — the group is waiting, not gone */
.paused .dot {
  background: var(--surface);
  color: var(--primary);
}
/* a task joining pops its dot onto the edge; one ending lets it go */
.dot-enter-active,
.dot-leave-active {
  transition:
    transform 0.2s ease,
    opacity 0.2s ease;
}
.dot-enter-from,
.dot-leave-to {
  opacity: 0;
  transform: translate(-50%, -50%) scale(0);
}
@media (prefers-reduced-motion: reduce) {
  .dot-enter-active,
  .dot-leave-active {
    transition: none;
  }
}
</style>
