<script setup lang="ts">
// The one stop glyph: a solid square set in a filled disc. Never an outlined
// square — that reads as a checkbox. The disc carries the accent, so a stop
// looks the same in a task card, a list row or a popup (see "Pause or stop"
// in AGENTS.md: pause keeps its two bars).
withDefaults(defineProps<{ size?: number }>(), { size: 20 })
</script>

<template>
  <svg
    class="stop-icon"
    data-test="stop-icon"
    viewBox="0 0 24 24"
    :width="size"
    :height="size"
    aria-hidden="true"
  >
    <circle class="disc" cx="12" cy="12" r="11" />
    <rect class="mark" x="8" y="8" width="8" height="8" rx="1.6" />
  </svg>
</template>

<style scoped>
.stop-icon {
  flex: none;
  display: block;
}
.disc {
  fill: var(--primary);
}
.mark {
  fill: var(--on-primary);
}
</style>
