<script setup lang="ts">
/**
 * Which goal the work-goal card is measuring against — a pill segmented
 * control shared by the collapsed card (where it rescales the bar) and the
 * expanded one (where it rebuilds the month plan).
 */
defineProps<{
  choices: { id: string; name: string }[]
  activeId: string | null
}>()

const emit = defineEmits<{ select: [id: string] }>()
</script>

<template>
  <div class="goal-switch" role="group" :aria-label="$t('goal.goalPick')" data-test="goal-pick">
    <button
      v-for="g in choices"
      :key="g.id"
      type="button"
      :data-test="`goal-pick-${g.id}`"
      :class="{ active: g.id === activeId }"
      :aria-pressed="g.id === activeId"
      @click="emit('select', g.id)"
    >
      {{ g.name }}
    </button>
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
.goal-switch button:hover {
  color: var(--text);
}
.goal-switch button.active {
  background: var(--primary-soft);
  color: var(--primary);
  font-weight: 600;
}
</style>
