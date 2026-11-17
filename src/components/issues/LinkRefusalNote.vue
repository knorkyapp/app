<script setup lang="ts">
import { useLinkRefusal } from '@/composables/useLinkRefusal'
import BaseButton from '@/components/ui/BaseButton.vue'

/** A failed add or link, said inline; or, as a `warning`, a link that worked
 *  on an issue other tasks hold too. With the way to that other task, when
 *  there is one. */
defineProps<{ message: string; taskId: string | null; warning?: boolean }>()

const { openTask } = useLinkRefusal()
</script>

<template>
  <p :class="warning ? 'warning' : 'error'" :role="warning ? 'status' : undefined">
    {{ message }}
    <BaseButton
      v-if="taskId"
      variant="plain"
      class="open"
      data-test="link-refusal-open"
      @click="openTask(taskId)"
    >
      {{ $t('issues.openTask') }}
    </BaseButton>
  </p>
</template>

<style scoped>
.error,
.warning {
  margin: 0;
}
.error {
  color: var(--danger);
}
/* the link was made: a note to read, not a failure */
.warning {
  color: var(--text);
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
