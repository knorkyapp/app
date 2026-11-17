<script setup lang="ts">
import { computed } from 'vue'
import { usePlanStore } from '@/stores/plan'
import { useViewStore } from '@/stores/view'
import BaseButton from '@/components/ui/BaseButton.vue'

/**
 * Says so when what is open is read-only on the account's plan (moment 3 of
 * the billing design). Given a `projectId` (a task's), that project decides;
 * otherwise the selection: the project, else a project without a client,
 * else the client, else the workspace. Without limits it never shows.
 */
const props = defineProps<{ projectId?: string }>()
const plan = usePlanStore()
const view = useViewStore()

const readOnly = computed(() => {
  const rules = plan.rules
  if (rules.unlimited) return false
  if (props.projectId) return !rules.projectIdEditable(props.projectId)
  const projectId = view.selectedProjectId
  if (projectId && projectId !== 'all') return !rules.projectIdEditable(projectId)
  if (view.selectedLooseProjectId) return !rules.projectIdEditable(view.selectedLooseProjectId)
  if (view.selectedClientId) return !rules.clientEditable(view.selectedClientId)
  if (view.selectedWorkspaceId) return !rules.workspaceEditable(view.selectedWorkspaceId)
  return false
})
</script>

<template>
  <div v-if="readOnly" class="card read-only" role="status" data-test="plan-read-only">
    <div class="words">
      <strong>{{ $t('plan.readOnly') }}</strong>
      <span class="muted">{{ $t('plan.readOnlyHint') }}</span>
    </div>
    <BaseButton
      v-if="plan.upgradeUrl"
      data-test="plan-read-only-upgrade"
      @click="plan.askUpgrade('read-only')"
    >
      {{ $t('plan.upgrade') }}
    </BaseButton>
  </div>
</template>

<style scoped>
.read-only {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
}
.words {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  min-width: 0;
}
.words .muted {
  font-size: 0.85rem;
}
</style>
