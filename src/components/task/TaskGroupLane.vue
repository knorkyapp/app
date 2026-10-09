<script setup lang="ts">
// The play/stop strip leading a group head, before the head's own: the same
// lane as TaskTransportLane, its glyph a list beside the play, for "the whole
// group". Stop (a square) once the whole group runs: those timers end, the
// others keep going (see "Pause or stop" in AGENTS.md).
defineProps<{ running: boolean }>()
const emit = defineEmits<{ play: [] }>()
</script>

<template>
  <button
    type="button"
    class="lane group-lane"
    :class="{ running }"
    :data-test="running ? 'stop-group' : 'start-group'"
    :title="running ? $t('tasks.stopGroup') : $t('tasks.startGroup')"
    :aria-label="running ? $t('tasks.stopGroup') : $t('tasks.startGroup')"
    @click.stop="emit('play')"
  >
    <svg class="glyph" viewBox="0 0 24 24" aria-hidden="true">
      <path
        d="M3 7h6M3 12h6M3 17h6"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        stroke-linecap="round"
      />
      <rect v-if="running" x="12" y="7.5" width="9" height="9" rx="2.2" />
      <polygon
        v-else
        points="13,7 20.5,12 13,17"
        stroke="currentColor"
        stroke-width="2.2"
        stroke-linejoin="round"
      />
    </svg>
  </button>
</template>

<style scoped src="./lane.css"></style>
<style scoped>
.group-lane {
  color: var(--text);
  /* flush against the head's own play lane: the card's gap is for content */
  margin-right: calc(-1 * var(--space-2));
}
.group-lane::after {
  right: 0;
}
.glyph {
  width: 20px;
  height: 20px;
  fill: currentColor;
}
.group-lane:hover {
  background: color-mix(in srgb, var(--c) 16%, transparent);
}
.group-lane.running {
  background: color-mix(in srgb, var(--primary) 12%, var(--surface));
  color: var(--primary);
}
</style>
