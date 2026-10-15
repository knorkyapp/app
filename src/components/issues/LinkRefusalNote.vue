<script setup lang="ts">
import { useLinkRefusal } from '@/composables/useLinkRefusal'

/** A failed add or link, said inline — with the way to the task that already
 *  holds the issue, when there is one. */
defineProps<{ message: string; taskId: string | null }>()

const { openTask } = useLinkRefusal()
</script>

<template>
  <p class="error">
    {{ message }}
    <button
      v-if="taskId"
      type="button"
      class="open"
      data-test="link-refusal-open"
      @click="openTask(taskId)"
    >
      {{ $t('issues.openTask') }}
    </button>
  </p>
</template>

<style scoped>
.error {
  margin: 0;
  color: var(--danger);
}
/* reads as part of the sentence, not as the page's main action */
.open {
  margin-left: var(--space-1);
  padding: 0;
  border: none;
  background: transparent;
  color: var(--primary);
  font: inherit;
  text-decoration: underline;
  cursor: pointer;
}
.open:hover {
  filter: none;
  color: var(--text);
}
</style>
