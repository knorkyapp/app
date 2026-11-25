<script setup lang="ts">
import AppTooltip from '@/components/ui/AppTooltip.vue'
import BaseButton from '@/components/ui/BaseButton.vue'

// A grouped task's way out of its group, on its card (TaskCard).
const emit = defineEmits<{ ungroup: [] }>()
</script>

<template>
  <AppTooltip :label="$t('tasks.removeFromGroup')">
    <BaseButton
      variant="plain"
      class="icon ungroup-btn"
      data-test="ungroup"
      :aria-label="$t('tasks.removeFromGroup')"
      @click.stop="emit('ungroup')"
    >
      <svg class="glyph" viewBox="0 0 24 24" aria-hidden="true">
        <rect
          x="10"
          y="5"
          width="10"
          height="14"
          rx="2"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
        />
        <path
          d="M13 12H3m4-4l-4 4 4 4"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
        />
      </svg>
    </BaseButton>
  </AppTooltip>
</template>

<style scoped src="./cardIcon.css"></style>
