<script setup lang="ts">
import { computed } from 'vue'
import { GridLayout } from 'grid-layout-plus'
import { useIsPhone } from '@/composables/useIsPhone'
import WidgetFrame from './WidgetFrame.vue'
import type { Widget, WidgetLayout } from './widget'

const props = defineProps<{ widgets: Widget[]; removable?: boolean }>()
const emit = defineEmits<{
  move: [changes: { id: string; layout: WidgetLayout }[]]
  remove: [id: string]
}>()
const phone = useIsPhone()

const byId = computed(() => new Map(props.widgets.map((w) => [w.id, w])))
const layout = computed(() => props.widgets.map((w) => ({ i: w.id, ...w.layout })))

// only what actually moved goes out: the server applies a move per widget,
// so a drag here never overwrites an agent's change to another widget
function onLayoutUpdated(
  next: { i: string | number; x: number; y: number; w: number; h: number }[],
) {
  const changes = next.flatMap(({ i, x, y, w, h }) => {
    const before = byId.value.get(String(i))?.layout
    if (!before || (before.x === x && before.y === y && before.w === w && before.h === h)) return []
    return [{ id: String(i), layout: { x, y, w, h } }]
  })
  if (changes.length) emit('move', changes)
}

// a phone stacks the widgets in grid order, one column, nothing to drag
const stacked = computed(() =>
  [...props.widgets].sort((a, b) => a.layout.y - b.layout.y || a.layout.x - b.layout.x),
)
</script>

<template>
  <div v-if="phone" class="dashboard-stack">
    <WidgetFrame
      v-for="w in stacked"
      :key="w.id"
      :widget="w"
      :removable="removable"
      :style="{ height: `${w.layout.h * 80}px` }"
      @remove="emit('remove', $event)"
    />
  </div>
  <GridLayout
    v-else
    :layout="layout"
    :col-num="12"
    :row-height="80"
    :margin="[12, 12]"
    vertical-compact
    @layout-updated="onLayoutUpdated"
  >
    <template #item="{ item }">
      <WidgetFrame
        v-if="byId.get(String(item.i))"
        :widget="byId.get(String(item.i))!"
        :removable="removable"
        @remove="emit('remove', $event)"
      />
    </template>
  </GridLayout>
</template>

<style scoped>
.dashboard-stack {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}
</style>
