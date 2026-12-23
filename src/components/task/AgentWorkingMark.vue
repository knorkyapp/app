<script setup lang="ts">
import { computed } from 'vue'
import { useAgentActivityStore } from '@/stores/agentActivity'

// A pulsing mark on a task a coding agent is working on right now. The pulse of
// a running timer (TaskTotal), but a diamond, not a dot: the agent's time is not
// yours, both can run at once, and an orange accent gives both one colour. Nothing at all while no agent works on the task.
const props = defineProps<{ taskId: string }>()
const activity = useAgentActivityStore()
const agents = computed(() => activity.agentsOn(props.taskId))
</script>

<template>
  <span
    v-if="agents"
    class="agent-mark"
    role="img"
    :title="$t('agentWork.workingNow', { agents })"
    :aria-label="$t('agentWork.workingNow', { agents })"
    data-test="agent-working"
  />
</template>

<style scoped>
/* the pointer's target is wider than the dot, so its title can be found */
.agent-mark {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 14px;
  height: 14px;
}
.agent-mark::before {
  content: '';
  width: 8px;
  height: 8px;
  border-radius: 1px;
  background: var(--agent-working);
  transform: rotate(45deg);
  animation: agent-pulse 1.6s ease-in-out infinite;
}
@keyframes agent-pulse {
  0%,
  100% {
    opacity: 1;
    transform: rotate(45deg) scale(1);
  }
  50% {
    opacity: 0.5;
    transform: rotate(45deg) scale(0.8);
  }
}
@media (prefers-reduced-motion: reduce) {
  .agent-mark::before {
    animation: none;
  }
}
</style>
