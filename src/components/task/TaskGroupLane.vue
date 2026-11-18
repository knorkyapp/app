<script setup lang="ts">
import AppTooltip from '@/components/ui/AppTooltip.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
// The play/stop strip leading a group head, before the head's own: the same
// lane as TaskTransportLane, its glyph a list beside the play, for "the whole
// group". Stop (the stop disc) once the whole group runs: those timers end, the
// others keep going (see "Pause or stop" in AGENTS.md).
defineProps<{ running: boolean }>()
const emit = defineEmits<{ play: [] }>()
</script>

<template>
  <AppTooltip :label="running ? $t('tasks.stopGroup') : $t('tasks.startGroup')">
    <BaseButton
      variant="plain"
      class="lane group-lane"
      :class="{ running }"
      :data-test="running ? 'stop-group' : 'start-group'"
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
        <!-- the stop disc, as StopIcon draws it, beside the lines -->
        <g v-if="running">
          <circle class="disc" cx="16.5" cy="12" r="6.5" />
          <rect class="mark" x="14.2" y="9.7" width="4.6" height="4.6" rx="1" />
        </g>
        <polygon
          v-else
          points="13,7 20.5,12 13,17"
          stroke="currentColor"
          stroke-width="2.2"
          stroke-linejoin="round"
        />
      </svg>
    </BaseButton>
  </AppTooltip>
</template>

<style scoped src="./lane.css"></style>
<style scoped>
.group-lane {
  color: var(--text);
  /* flush against the head's own play lane: the card's gap is for content */
  margin-right: calc(-1 * var(--row-gap)); /* the card's gap (TaskCard) */
}
.group-lane::after {
  right: 0;
}
.glyph {
  width: 20px;
  height: 20px;
  fill: currentColor;
}
.disc {
  fill: var(--primary);
}
.mark {
  fill: var(--on-primary);
}
.group-lane:hover {
  background: color-mix(in srgb, var(--c) 16%, transparent);
}
.group-lane.running {
  background: color-mix(in srgb, var(--primary) 12%, var(--surface));
  color: var(--primary);
}
</style>
