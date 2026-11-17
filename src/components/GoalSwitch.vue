<script setup lang="ts">
import type { Component } from 'vue'
import BaseButton from '@/components/ui/BaseButton.vue'

/**
 * Which goal the work-goal card is measuring against — a pill segmented
 * control shared by the collapsed card (where it rescales the bar) and the
 * expanded one (where it rebuilds the month plan).
 */
defineProps<{
  /** A choice with an icon shows the icon, and its name only as a tooltip. */
  choices: { id: string; name: string; icon?: Component }[]
  activeId: string | null
}>()

const emit = defineEmits<{ select: [id: string] }>()
</script>

<template>
  <div class="goal-switch" role="group" :aria-label="$t('goal.goalPick')" data-test="goal-pick">
    <BaseButton
      v-for="g in choices"
      :key="g.id"
      variant="plain"
      :data-test="`goal-pick-${g.id}`"
      :class="{ active: g.id === activeId }"
      :aria-pressed="g.id === activeId"
      :aria-label="g.icon ? g.name : undefined"
      :title="g.icon ? g.name : undefined"
      @click="emit('select', g.id)"
    >
      <component :is="g.icon" v-if="g.icon" class="choice-icon" :size="12" :stroke-width="2.25" />
      <template v-else>{{ g.name }}</template>
    </BaseButton>
  </div>
</template>

<style scoped>
.goal-switch {
  display: inline-flex;
  border: 1px solid var(--border);
  border-radius: 999px;
  padding: 1px;
  gap: 1px;
}
/* sheds the global button fill: only the picked goal carries a surface */
.goal-switch button {
  padding: 1px var(--space-2);
  border: none;
  border-radius: 999px;
  background: transparent;
  color: var(--text-muted);
  font: inherit;
  font-size: 0.68rem;
  cursor: pointer;
}
/* an icon sits on the text's centre line, at the height of a word */
.choice-icon {
  display: block;
}
.goal-switch button:hover {
  color: var(--text);
}
.goal-switch button.active {
  background: var(--primary-soft);
  color: var(--primary);
  font-weight: 600;
}
</style>
