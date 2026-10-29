<script setup lang="ts">
import { computed } from 'vue'
import { useFormat } from '@/composables/useFormat'
import type { BlockTask } from '@/utils/calendarEvents'

// What one block in the calendar shows: its name (a task's, or "3 tasks"),
// when it ran and, for several tasks, their names below as far as there is
// room. A short block puts all of it on one line. Pointing at it shows the
// whole of it.
const props = defineProps<{
  title: string
  start: Date
  end: Date
  tasks?: BlockTask[]
  color?: string
  /** no room for a second line: the name and when it started, side by side */
  short?: boolean
  /** how many task names fit below the name and time */
  room?: number
  /** a month day: only the title */
  bare?: boolean
}>()

const fmt = useFormat()

const range = computed(
  () => `${fmt.time(props.start.toISOString())}–${fmt.time(props.end.toISOString())}`,
)
const startTime = computed(() => fmt.time(props.start.toISOString()))
const listed = computed(() => (props.tasks && props.tasks.length > 1 ? props.tasks : []))
// whole lines only: the names that fit, and "+2" for the rest
const shown = computed(() => {
  const room = props.room ?? 0
  if (room <= 0 || props.short || props.bare) return { names: [], more: 0 }
  const fits = listed.value.length <= room ? listed.value.length : room - 1
  // "+2" alone would only repeat the title's "2 tasks"
  if (fits === 0) return { names: [], more: 0 }
  return { names: listed.value.slice(0, fits), more: listed.value.length - fits }
})
const tooltip = computed(() =>
  props.bare
    ? props.title
    : [
        props.title,
        range.value,
        ...listed.value.map((t) => `${t.title} · ${fmt.duration(t.ms)}`),
      ].join('\n'),
)
</script>

<template>
  <div
    class="blk"
    :class="{ short, bare }"
    :style="color ? { '--blk-color': color } : undefined"
    :title="tooltip"
  >
    <span class="blk-title">{{ title }}</span>
    <span v-if="!bare" class="blk-time">{{ short ? startTime : range }}</span>
    <ul v-if="shown.names.length || shown.more" class="blk-tasks">
      <li v-for="t in shown.names" :key="t.taskId">{{ t.title }}</li>
      <li v-if="shown.more" class="more">+{{ shown.more }}</li>
    </ul>
  </div>
</template>

<style scoped>
.blk {
  display: flex;
  flex-direction: column;
  gap: 1px;
  height: 100%;
  padding: 2px 6px;
  border-left: 3px solid var(--blk-color, var(--primary));
  text-align: left;
  overflow: hidden;
  box-sizing: border-box;
}
.blk.short {
  flex-direction: row;
  align-items: baseline;
  gap: 6px;
  padding-block: 1px;
}
.blk.bare {
  border-left: none;
  align-items: center;
  justify-content: center;
}
.blk-title {
  font-size: 0.75rem;
  font-weight: 600;
  line-height: 1.25;
  min-width: 0;
  /* a long name keeps to two lines and ends in "…" instead of being cut mid-word */
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  line-clamp: 2;
  overflow: hidden;
  overflow-wrap: anywhere;
}
.blk.short .blk-title {
  display: block;
  flex: 1 1 auto;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.blk-time {
  flex: none;
  font-size: 0.68rem;
  font-variant-numeric: tabular-nums;
  line-height: 1.25;
  opacity: 0.75;
  white-space: nowrap;
}
.blk-tasks {
  margin: 2px 0 0;
  padding: 0;
  list-style: none;
  font-size: 0.68rem;
  /* fixed, so CalendarView can tell how many lines fit (LIST_LINE_PX) */
  line-height: 14px;
  overflow: hidden;
}
.blk-tasks li {
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.blk-tasks li::before {
  content: '· ';
  opacity: 0.6;
}
.blk-tasks li.more {
  opacity: 0.75;
}
.blk-tasks li.more::before {
  content: none;
}
</style>
