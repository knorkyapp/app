<script setup lang="ts">
import { computed } from 'vue'

// A group drawn as a tree: a line runs down from the head, starting at its
// bottom edge under the start-all lane (never across that button),
// and branches into each sub-task, like a file tree. Each card draws its own
// stretch — beside itself, and up through the gap above it — so the pieces
// join into one line. A child sits one lane in (TaskCard's indent), so the
// line of level i runs down the middle of lane i of the head above it.
const props = defineProps<{
  /** One entry per level: does that level's line go on below this card? */
  trail: boolean[]
  /** An open group head: its line starts here, under the start-all lane. */
  opens: boolean
}>()

const own = computed(() => props.trail.length - 1)
// the ancestors' lines that pass by this card on their way to a later sibling
const passing = computed(() => props.trail.slice(0, -1).flatMap((goesOn, i) => (goesOn ? [i] : [])))
/** Where column `i` runs, in lanes from the card's left edge (negative: left of it). */
const at = (i: number) => ({ '--col': i - props.trail.length + 0.5 })
</script>

<template>
  <div class="tree" aria-hidden="true" data-test="tree-lines">
    <span v-for="i in passing" :key="i" class="line pass" :style="at(i)" />
    <template v-if="own >= 0">
      <span v-if="trail[own]" class="line pass" data-test="tree-tee" :style="at(own)" />
      <span class="line elbow" :class="{ last: !trail[own] }" :style="at(own)" />
    </template>
    <span v-if="opens" class="line stem" data-test="tree-stem" />
  </div>
</template>

<style scoped>
/* Out of the card's layout, over its padding box; nothing here takes a click. */
.tree {
  position: absolute;
  inset: 0;
  pointer-events: none;
}
/* The card's padding box is the frame. Its top: 0 is inside its 1px border, so a
   line that climbs the gap above goes one border further; one that runs on
   below goes past its own border and the group head's extra room (--tail). */
.line {
  --ink: color-mix(in srgb, var(--text-muted) 55%, transparent);
  position: absolute;
  left: calc(var(--col) * var(--lane-w) - 0.5px);
  width: 0;
  border-left: 1px solid var(--ink);
}
.pass {
  top: calc(-1 * var(--space-2) - 1px);
  bottom: calc(-1px - var(--tail));
}
/* down to the card's middle and across into it: ├ with a .pass beside it,
   └ (rounded) as the last child */
.elbow {
  top: calc(-1 * var(--space-2) - 1px);
  height: calc(50% + var(--space-2) + 1px);
  width: calc(var(--lane-w) / 2 - 1px);
  border-bottom: 1px solid var(--ink);
}
.elbow:not(.last) {
  border-left: none;
}
.elbow.last {
  border-bottom-left-radius: 6px;
}
/* from the head's bottom edge, under its start-all lane, down through its tail */
.stem {
  --col: 0.5;
  top: calc(100% + 1px);
  bottom: calc(-1px - var(--tail));
}
</style>
