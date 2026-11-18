<script setup lang="ts">
import { computed } from 'vue'
import { Settings } from '@lucide/vue'
import AppTooltip from '@/components/ui/AppTooltip.vue'
import BaseButton from '@/components/ui/BaseButton.vue'

// One client or loose project in the sidebar: a row that selects it, and a
// cog beside it that opens its settings. Only client rows can be dragged.
const props = defineProps<{
  name: string
  color: string
  glyph: string
  active: boolean
  archived?: boolean
  dragging?: boolean
  dragOver?: boolean
  draggable?: boolean
  linkTest: string
  settingsTo: string
  settingsLabel: string
  settingsTest: string
}>()
const emit = defineEmits<{
  pick: []
  dragstart: [e: DragEvent]
  dragover: [e: DragEvent]
  drop: []
  dragend: []
}>()

// Bound only on a draggable row: preventing `dragover` is what makes an
// element a drop target, and a loose project is never one.
const dragHandlers = computed(() =>
  props.draggable
    ? {
        dragstart: (e: DragEvent) => emit('dragstart', e),
        dragover: (e: DragEvent) => {
          e.preventDefault()
          emit('dragover', e)
        },
        drop: (e: DragEvent) => {
          e.preventDefault()
          emit('drop')
        },
        dragend: () => emit('dragend'),
      }
    : {},
)
</script>

<template>
  <div class="custrow" :class="{ active, archived, dragging, 'drag-over': dragOver }">
    <BaseButton
      variant="plain"
      class="custlink"
      :title="name"
      :draggable="draggable ? 'true' : undefined"
      :data-test="linkTest"
      v-on="dragHandlers"
      @click="emit('pick')"
    >
      <span class="dot" :style="{ background: color }">{{ glyph }}</span>
      <span class="custname label">{{ name }}</span>
    </BaseButton>
    <AppTooltip :label="settingsLabel">
      <RouterLink
        class="cog"
        :to="settingsTo"
        :aria-label="settingsLabel"
        :data-test="settingsTest"
      >
        <Settings :size="14" />
      </RouterLink>
    </AppTooltip>
  </div>
</template>

<style scoped>
/* The row owns the highlight; the link inside is transparent so the hover
   background reaches under the settings cog sitting beside it. */
.custrow {
  display: flex;
  align-items: center;
  border: 1px solid transparent;
  border-radius: var(--radius);
  color: var(--text-muted);
}
.custrow:hover {
  background: var(--surface-hover);
  color: var(--text);
}
.custrow.active {
  background: var(--primary-soft);
  color: var(--primary);
  font-weight: 600;
}
.custrow.dragging {
  opacity: 0.5;
}
.custrow.drag-over {
  border-color: var(--primary);
  box-shadow: inset 0 2px 0 0 var(--primary);
}
.custrow.archived {
  opacity: 0.55;
  font-style: italic;
}
.custrow.archived .dot {
  filter: grayscale(1);
}
.custlink {
  flex: 1 1 auto;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-2) var(--row-inset);
  border: none;
  border-radius: var(--radius);
  background: transparent;
  color: inherit;
  font: inherit;
  font-weight: inherit;
  text-align: left;
  cursor: pointer;
}
/* Revealed on hover, but the space is reserved at all times (opacity, not
   display), so the name does not re-wrap the moment the pointer enters. */
.cog {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  margin-right: var(--space-2);
  border-radius: var(--radius-sm);
  color: inherit;
  opacity: 0;
  transition:
    opacity 0.12s ease,
    background 0.12s ease;
}
.custrow:hover .cog,
.custrow:focus-within .cog,
.cog:focus-visible {
  opacity: 1;
}
.cog:hover {
  background: var(--surface);
}
.custname {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
