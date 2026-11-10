<script setup lang="ts">
import { computed } from 'vue'
import IssueBadge from '@/components/IssueBadge.vue'
import type { PaletteItem } from '@/palette/items'

const props = defineProps<{
  item: PaletteItem
  optionId: string
  active: boolean
  query: string
  /** The command's shortcut as aria-keyshortcuts spells it. */
  shortcutKeys?: string | null
}>()
const emit = defineEmits<{ choose: [] }>()

/** The task title cut into pieces, the ones matching the query marked. */
const segments = computed(() => {
  if (props.item.kind !== 'task') return []
  const title = props.item.title
  const q = props.query.trim().toLowerCase()
  if (!q) return [{ text: title, hit: false }]
  const lc = title.toLowerCase()
  const out: { text: string; hit: boolean }[] = []
  let i = 0
  while (i < title.length) {
    const idx = lc.indexOf(q, i)
    if (idx === -1) {
      out.push({ text: title.slice(i), hit: false })
      break
    }
    if (idx > i) out.push({ text: title.slice(i, idx), hit: false })
    out.push({ text: title.slice(idx, idx + q.length), hit: true })
    i = idx + q.length
  }
  return out
})
</script>

<template>
  <!-- mousedown is held back so a click keeps the focus in the field -->
  <!-- eslint-disable-next-line vuejs-accessibility/click-events-have-key-events, vuejs-accessibility/interactive-supports-focus -- the palette input drives the options by arrow keys and Enter (aria-activedescendant); the click is the mouse route -->
  <li
    :id="optionId"
    role="option"
    class="row"
    :class="{ active }"
    :aria-selected="active"
    :aria-keyshortcuts="shortcutKeys ?? undefined"
    @mousedown.prevent
    @click="emit('choose')"
  >
    <template v-if="item.kind === 'task'">
      <span class="title" :class="{ done: item.done }"
        ><template v-for="(seg, i) in segments" :key="i"
          ><mark v-if="seg.hit" class="hl">{{ seg.text }}</mark
          ><template v-else>{{ seg.text }}</template></template
        ></span
      >
      <span class="ctx">
        <!-- static: the row acts on a click, so a nested link would fight it -->
        <IssueBadge v-if="item.issue" :link="item.issue" static />
        <span>{{ item.context }}</span>
      </span>
    </template>
    <span v-else-if="item.kind === 'project'" class="title line">
      <span class="dot" :style="{ background: item.color }" aria-hidden="true" />{{ item.name }}
    </span>
    <span v-else-if="item.kind === 'client'" class="title">{{ item.name }}</span>
    <span v-else class="title line">
      <span class="label">{{ item.label }}</span>
      <kbd v-if="item.keys" class="keys">{{ item.keys }}</kbd>
    </span>
  </li>
</template>

<style scoped>
.row {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 1px;
  padding: var(--space-2) var(--space-3);
  border-radius: var(--radius-sm);
  color: var(--text);
  cursor: pointer;
}
.row:hover {
  background: var(--surface-hover);
}
.row.active {
  background: var(--primary-soft);
  box-shadow: inset 3px 0 0 var(--primary);
}
/* the muted lines take full text colour on the tinted row, where muted ink
   would fall below 4.5:1 */
.row.active .ctx,
.row.active .keys,
.row.active .title.done {
  color: var(--text);
}
.title {
  font-weight: 500;
  color: var(--text);
  overflow-wrap: anywhere;
}
.title.done {
  text-decoration: line-through;
  color: var(--text-muted);
}
.line {
  display: flex;
  align-items: center;
  gap: var(--space-2);
}
.label {
  flex: 1 1 auto;
  min-width: 0;
}
.dot {
  flex: none;
  width: 10px;
  height: 10px;
  border-radius: 50%;
}
.hl {
  background: color-mix(in srgb, var(--primary) 30%, transparent);
  color: var(--text);
  border-radius: 3px;
  padding: 0 1px;
  font-weight: 700;
}
.ctx {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--space-2);
  font-size: 0.78rem;
  color: var(--text-muted);
}
.keys {
  flex: none;
  font-family: inherit;
  font-size: 0.75rem;
  color: var(--text-muted);
  padding: 1px var(--space-1);
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--surface);
}
</style>
