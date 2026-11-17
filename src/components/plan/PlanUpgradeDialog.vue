<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { DialogTitle } from 'reka-ui'
import AppDialog from '@/components/ui/AppDialog.vue'
import { ALERT_LAYER } from '@/components/ui/layers'
import { sameLimits, usePlanStore, type UpgradeReason } from '@/stores/plan'
import { openExternal } from '@/utils/openExternal'
import BaseButton from '@/components/ui/BaseButton.vue'

/**
 * The upgrade window: the account's plan stops something — a second
 * workspace, client or project, or a change to a read-only item. It says
 * what the plan allows, never a price (prices change without an app
 * release), and offers the website's upgrade page. Without an upgrade link
 * (a self-hosted server) it only explains.
 */
const props = defineProps<{ reason: UpgradeReason }>()
const emit = defineEmits<{ close: [] }>()

const plan = usePlanStore()
const { t } = useI18n()
const stillLimited = ref(false)

const limitOf = computed(() => {
  const limits = plan.limits
  if (props.reason === 'workspace') return limits.workspaces
  if (props.reason === 'client') return limits.clients
  if (props.reason === 'project') return limits.projects
  if (props.reason === 'task') return limits.tasks
  return null
})

const message = computed(() =>
  props.reason === 'read-only'
    ? t('plan.readOnlyExplained')
    : t(`plan.allows.${props.reason}`, { count: limitOf.value ?? 0 }, limitOf.value ?? 0),
)

function upgrade(): void {
  if (plan.upgradeUrl) void openExternal(plan.upgradeUrl)
}

async function upgraded(): Promise<void> {
  stillLimited.value = false
  const before = plan.limits
  await plan.check()
  // by value: a new answer with the same limits is a new object, and the plan
  // has still not changed
  if (sameLimits(plan.limits, before)) stillLimited.value = true
  else emit('close')
}
</script>

<template>
  <AppDialog
    max-width="440px"
    :z-index="ALERT_LAYER"
    data-test="plan-upgrade"
    @close="emit('close')"
  >
    <DialogTitle as="h2">{{ $t('plan.upgradeTitle') }}</DialogTitle>
    <p>{{ message }}</p>
    <p v-if="plan.upgradeUrl" class="muted">{{ $t('plan.paidRemoves') }}</p>
    <p v-else class="muted">{{ $t('plan.askAdmin') }}</p>
    <p v-if="stillLimited" class="muted" role="status">{{ $t('plan.stillLimited') }}</p>
    <div class="actions">
      <BaseButton data-test="plan-not-now" @click="emit('close')">
        {{ $t('plan.notNow') }}
      </BaseButton>
      <BaseButton
        v-if="plan.upgradeUrl"
        data-test="plan-upgraded"
        :disabled="plan.checking"
        @click="upgraded"
      >
        {{ $t('plan.upgraded') }}
      </BaseButton>
      <BaseButton
        v-if="plan.upgradeUrl"
        variant="primary"
        class="primary"
        data-test="plan-upgrade-open"
        @click="upgrade"
      >
        {{ $t('plan.upgrade') }}
      </BaseButton>
    </div>
  </AppDialog>
</template>

<style scoped>
h2,
p {
  margin: 0;
}
.actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: var(--space-2);
}
</style>
