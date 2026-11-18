<script setup lang="ts">
import { CircleCheck, Pin } from '@lucide/vue'
import { useLongPress } from '@/composables/useLongPress'
import type { MonthPlanDay } from '@/utils/workGoal'
import DayEditButton from './DayEditButton.vue'
import BaseButton from '@/components/ui/BaseButton.vue'

// One day of the month plan's calendar: its number, what it holds, a tap that
// counts it as a working day or not, and a long press, a right-click or the
// pencil that shows on hover, which set its own time. The pencil is a button
// of its own beside the day's, since a button cannot hold another.
defineProps<{
  day: MonthPlanDay & {
    amount: string
    sub: string | null
    won: boolean
    title: string
    editLabel: string
  }
  /** The grid column of the month's first day; the rest flow on from it. */
  column?: number
}>()
const emit = defineEmits<{ toggle: []; edit: [] }>()

const press = useLongPress(
  () => emit('edit'),
  () => emit('toggle'),
)
</script>

<template>
  <div class="day-slot" :style="column ? { gridColumnStart: column } : undefined">
    <BaseButton
      variant="plain"
      class="day-card pace-cell"
      :class="[
        day.isPast ? `tier-${day.tier}` : null,
        { today: day.isToday, off: !day.isWorking, past: day.isPast },
      ]"
      :data-test="`goal-month-day-${day.dateKey}`"
      :title="day.title"
      :aria-pressed="day.isWorking"
      @pointerdown="press.onPointerdown"
      @pointermove="press.onPointermove"
      @pointerup="press.onPointerup"
      @pointercancel="press.onPointercancel"
      @pointerleave="press.onPointerleave"
      @contextmenu="press.onContextmenu"
      @click="press.onClick"
    >
      <span class="pace-day-head">
        <span class="pace-day-num">{{ day.dayOfMonth }}</span>
      </span>
      <!-- this day carried its share of the month; the tint says the same
         thing, and colour alone should never have to. It sits in the
         corner, out of the numbers' way, so it costs the cell no room. -->
      <CircleCheck v-if="day.won" class="day-won" :size="14" data-test="goal-month-won" />
      <!-- an own time: the plan asks this day for exactly what the user set -->
      <Pin v-if="day.ownMs !== null" class="day-own" :size="10" data-test="goal-month-own" />
      <span class="day-time" :class="{ 'day-today': day.isToday }">{{ day.amount }}</span>
      <!-- always rendered, blank unless today: three line boxes on every
         cell is what keeps the rows the same height -->
      <span class="day-sub" data-test="goal-month-sub">{{ day.sub ?? '' }}</span>
    </BaseButton>
    <DayEditButton :label="day.editLabel" :date-key="day.dateKey" @edit="emit('edit')" />
  </div>
</template>

<style scoped>
/* a real <button>, so the global button fill has to be undone here; the tier
   rules below re-colour it where a past day earned it */
.day-card {
  position: relative; /* anchors the share tick to the cell's corner */
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 1px;
  padding: var(--space-1) 2px;
  border: 1px solid transparent;
  border-radius: var(--radius-sm);
  background: var(--surface-hover);
  min-width: 0;
  font: inherit;
  color: var(--text);
  cursor: pointer;
  /* a held finger opens the own time, not the text selection or iOS's menu */
  user-select: none;
  -webkit-touch-callout: none;
  transition:
    border-color 0.12s ease,
    background 0.12s ease;
}
.pace-cell:hover {
  border-color: color-mix(in srgb, var(--primary) 45%, var(--border));
}
.pace-cell:focus-visible {
  outline: none;
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--text) 45%, transparent);
}
.day-time {
  font-size: 0.7rem;
  font-variant-numeric: tabular-nums;
  color: var(--text);
}
/* A day that carried its share, in the cell's own tier colour so the tick
   belongs to the day it sits on rather than floating over it. Pinned to the
   top-right corner, beside the centred day number: the lines below it are
   where the numbers are, and on today's cell they fill the whole width. The
   same spot in every cell, so a glance down a week reads as a row of ticks. */
.day-won {
  position: absolute;
  top: 2px;
  right: 2px;
  color: inherit;
  opacity: 1;
}
/* the own-time pin mirrors it in the other corner */
.day-own {
  position: absolute;
  top: 3px;
  left: 3px;
  color: var(--primary);
}
/* the day number's own line, held at a fixed height so every row lines up */
.pace-day-head {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 2px;
  min-height: 12px;
}
.pace-day-num {
  font-size: 0.62rem;
  line-height: 1.1;
  font-variant-numeric: tabular-nums;
  color: var(--text-muted);
}
/* a day the user has switched off: hollow, like a free day. Its numbers stay
   at full muted strength (4.5:1): the faint tint is what sets the day apart */
.pace-cell.off {
  background: color-mix(in srgb, var(--text-muted) 8%, var(--surface));
}
.pace-cell.off .day-time {
  color: var(--text-muted);
}
/* A past day reports what was tracked, so its tier outranks the free-day tint:
   the hours happened whether or not the day counts towards the plan. These sit
   after .off deliberately — equal specificity, later wins. The tier colour of
   the text is pulled toward --text, which keeps it readable (4.5:1) on its
   own tint in the light base and the dark one alike. */
.pace-cell.tier-partial {
  background: color-mix(in srgb, #e8a13c 20%, var(--surface));
  color: color-mix(in srgb, #b8791f 60%, var(--text));
}
.pace-cell.tier-full {
  background: color-mix(in srgb, var(--success) 20%, var(--surface));
  color: color-mix(in srgb, var(--success) 60%, var(--text));
}
.pace-cell.tier-over {
  background: color-mix(in srgb, #8b5cf6 20%, var(--surface));
  color: color-mix(in srgb, #7c4ddb 60%, var(--text));
}
.pace-cell.tier-partial .day-time,
.pace-cell.tier-full .day-time,
.pace-cell.tier-over .day-time,
.pace-cell.tier-partial .pace-day-num,
.pace-cell.tier-full .pace-day-num,
.pace-cell.tier-over .pace-day-num {
  color: inherit;
  opacity: 1;
}
/* What today still asks for is the one number in the grid worth finding at a
   glance, so it is the only bold one — and it takes full contrast rather than
   the tier colour the rest of its cell wears. */
.pace-cell .day-time.day-today {
  font-size: 0.8rem;
  font-weight: 700;
  color: var(--text);
  opacity: 1;
}
/* a firmer ring than the 1px border every other cell shares */
.pace-cell.today {
  border-color: var(--primary);
  box-shadow: inset 0 0 0 1px var(--primary);
}
.pace-cell.today:focus-visible {
  box-shadow:
    inset 0 0 0 1px var(--primary),
    0 0 0 2px color-mix(in srgb, var(--text) 45%, transparent);
}
/* Today's second number: the total so far, under what is still to do. The
   element is on every cell and empty on most of them — an empty block is 0px
   tall, so the reserved line has to be asked for explicitly. */
.day-sub {
  font-size: 0.62rem;
  line-height: 1.1;
  /* one line of this element's own text — 1.1em resolves to exactly the
     line-height above, and unlike `1lh` it works everywhere */
  min-height: 1.1em;
  font-variant-numeric: tabular-nums;
  color: var(--text-muted);
}
.pace-cell.tier-partial .day-sub,
.pace-cell.tier-full .day-sub,
.pace-cell.tier-over .day-sub {
  color: inherit;
}
/* history is quieter than the plan ahead — it is context, not a to-do — in
   muted ink, never fainter: these numbers are text and keep 4.5:1 */
.pace-cell.past.tier-none .day-time {
  color: var(--text-muted);
}
@media (prefers-reduced-motion: reduce) {
  .pace-cell {
    transition: none;
  }
}
</style>
