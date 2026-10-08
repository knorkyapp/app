<script setup lang="ts">
import { useFormat } from '@/composables/useFormat'

// A task card's time column: the total, which opens the time editor, with a
// pulsing dot while the timer runs. Not `editable` (a phone), it is plain text,
// so a tap on it reaches the card and opens the drawer, which edits the time.
withDefaults(
  defineProps<{
    totalMs: number
    running: boolean
    /** 2+ timers at once: time is credited at a divided rate, shown in italic. */
    parallel?: boolean
    /** Whether a click opens the time editor; default true. */
    editable?: boolean
  }>(),
  { editable: true },
)
const emit = defineEmits<{ edit: [] }>()
const fmt = useFormat()
</script>

<template>
  <component
    :is="editable ? 'button' : 'span'"
    :type="editable ? 'button' : undefined"
    class="task-total"
    :class="{ live: running, parallel: running && parallel, static: !editable }"
    data-test="task-total"
    :disabled="editable ? running : undefined"
    :title="running || !editable ? $t('tasks.totalTracked') : $t('tasks.editTime')"
    @click="editable && emit('edit')"
  >
    <!-- always rendered so its width + the flex gap are reserved; hidden
         (not removed) when idle, so the total doesn't shift on start/stop -->
    <span class="live-dot" :class="{ 'is-hidden': !running }" aria-hidden="true" />
    <span class="total-val">{{ fmt.duration(totalMs) }}</span>
  </component>
</template>

<style scoped>
.task-total {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  justify-content: flex-end;
  gap: var(--space-1);
  /* a fixed column so every row's duration lines up, like a track length */
  min-width: 66px;
  border: 1px solid transparent;
  background: transparent;
  font: inherit;
  font-weight: 500;
  color: var(--text-muted);
  font-variant-numeric: tabular-nums;
  font-size: 0.82rem;
  white-space: nowrap;
  /* No padding here: the button is a fixed-width column holding a right-aligned
     number and a reserved slot for the live dot, so tinting the button itself
     would paint a box far wider than the text it belongs to. The padding, and
     with it the hover tint, sits on the value instead. */
  padding: 0;
  cursor: pointer;
  transition: color 0.18s ease;
}
.total-val {
  padding: 2px var(--space-2);
  border-radius: var(--radius-sm);
  transition:
    background 0.12s ease,
    color 0.18s ease;
}
.task-total:hover:not(:disabled) .total-val {
  background: color-mix(in srgb, var(--text) 7%, transparent);
  color: var(--text);
}
.task-total:disabled {
  cursor: default;
}
/* plain text: the card's own pointer and click apply */
.task-total.static {
  cursor: inherit;
}
/* running: same "7m" format, just a touch bolder + accent colored (no size
   change, so the value barely moves when a timer starts) */
.task-total.live {
  color: var(--primary);
  font-weight: 600;
  animation: total-pop 0.34s cubic-bezier(0.34, 1.56, 0.64, 1);
}
.task-total.parallel {
  font-style: italic;
}
@keyframes total-pop {
  0% {
    transform: scale(1);
  }
  45% {
    transform: scale(1.14);
  }
  100% {
    transform: scale(1);
  }
}
/* a gentle "it's live" pulse */
.live-dot {
  width: 6px;
  height: 6px;
  flex: 0 0 auto;
  border-radius: 50%;
  background: var(--primary);
  animation: live-pulse 1.6s ease-in-out infinite;
}
/* idle: keep the reserved space (dot + flex gap) but hide the dot, so the
   total value stays put whether or not a timer is running */
.live-dot.is-hidden {
  visibility: hidden;
  animation: none;
}
@keyframes live-pulse {
  0%,
  100% {
    opacity: 1;
    transform: scale(1);
  }
  50% {
    opacity: 0.35;
    transform: scale(0.8);
  }
}
@media (prefers-reduced-motion: reduce) {
  .task-total.live,
  .live-dot {
    animation: none;
  }
}
/* A phone: a narrower column ("3h 35m" still fits) leaves the title room. */
@media (max-width: 640px) {
  .task-total {
    min-width: 52px;
  }
  .total-val {
    padding: 2px var(--space-1);
  }
}
</style>
