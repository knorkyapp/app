<script setup lang="ts">
// The play/stop strip leading a task card: softly-rounded neutral glyphs.
defineProps<{ running: boolean }>()
const emit = defineEmits<{ start: []; stop: [] }>()
</script>

<template>
  <button
    v-if="running"
    type="button"
    class="lane transport stop running"
    data-test="stop"
    :title="$t('top.stopTimer')"
    @click="emit('stop')"
  >
    <svg class="glyph" viewBox="0 0 24 24" aria-hidden="true">
      <rect x="7" y="7" width="10" height="10" rx="2.5" />
    </svg>
  </button>
  <button
    v-else
    type="button"
    class="lane transport start"
    data-test="start"
    :title="$t('tasks.startTimer')"
    @click="emit('start')"
  >
    <svg class="glyph" viewBox="0 0 24 24" aria-hidden="true">
      <polygon
        points="9,6.5 17.5,12 9,17.5"
        stroke="currentColor"
        stroke-width="2.4"
        stroke-linejoin="round"
      />
    </svg>
  </button>
</template>

<style scoped src="./lane.css"></style>
<style scoped>
.transport {
  color: var(--text);
}
.transport::after {
  right: 0;
}
.glyph {
  width: 18px;
  height: 18px;
  fill: currentColor; /* solid play/stop with gently rounded corners */
}
/* the card stays on its plain surface while a lane is hovered, so this wash is
   the only thing that lights up */
.transport:hover {
  background: color-mix(in srgb, var(--c) 16%, transparent);
}
.transport.running {
  background: color-mix(in srgb, var(--primary) 12%, var(--surface));
  color: var(--primary);
}
</style>
