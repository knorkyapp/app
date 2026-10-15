<script setup lang="ts">
import { computed } from 'vue'
import { Circle, CircleCheck, CircleDashed, CircleDot, CircleX } from '@lucide/vue'
import type { IssueStatus } from '@/storage/Repository'

// The state of a linked issue as one glyph, the same for every tracker: what
// is still to come is an outline, work under way has a centre, the two ends
// are a tick and a cross. The words are the host's (a title or a label).
const props = defineProps<{ status: IssueStatus }>()

const ICONS = {
  backlog: CircleDashed,
  todo: Circle,
  inProgress: CircleDot,
  done: CircleCheck,
  canceled: CircleX,
} as const

const icon = computed(() => ICONS[props.status])
</script>

<template>
  <component
    :is="icon"
    class="issue-status"
    :class="status"
    :size="12"
    aria-hidden="true"
    data-test="issue-status-icon"
    :data-status="status"
  />
</template>

<style scoped>
.issue-status.inProgress {
  color: var(--primary);
}
.issue-status.done {
  color: var(--success);
}
</style>
