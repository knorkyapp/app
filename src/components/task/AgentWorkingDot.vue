<script setup lang="ts">
import { computed } from 'vue'
import { useAgentActivityStore } from '@/stores/agentActivity'

// A pulsing dot on a task a coding agent is working on right now. The pulse of
// a running timer (TaskTotal) in another colour: the agent's time is not yours,
// and both can run at once. Nothing at all while no agent works on the task.
const props = defineProps<{ taskId: string }>()
const activity = useAgentActivityStore()
const agents = computed(() => activity.agentsOn(props.taskId))
</script>

<template>
  <span
    v-if="agents"
    class="agent-dot"
    role="img"
    :title="$t('agentWork.workingNow', { agents })"
    :aria-label="$t('agentWork.workingNow', { agents })"
    data-test="agent-working"
  />
</template>

<style scoped>
/* the pointer's target is wider than the dot, so its title can be found */
.agent-dot {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 14px;
  height: 14px;
}
.agent-dot::before {
  content: '';
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--agent-working);
  animation: agent-pulse 1.6s ease-in-out infinite;
}
@keyframes agent-pulse {
  0%,
  100% {
    opacity: 1;
    transform: scale(1);
  }
  50% {
    opacity: 0.35;
    transform: scale(0.8);
  }
}
@media (prefers-reduced-motion: reduce) {
  .agent-dot::before {
    animation: none;
  }
}
</style>
