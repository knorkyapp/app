<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { DialogTitle } from 'reka-ui'
import AppDialog from '@/components/ui/AppDialog.vue'
import { ALERT_LAYER } from '@/components/ui/layers'
import type { LimitedKind } from '@/capabilities/planRules'
import { useAccountStore } from '@/stores/account'
import { usePlanStore } from '@/stores/plan'
import { openExternal } from '@/utils/openExternal'

/**
 * Right after signing in, before anything is uploaded: this device holds
 * more workspaces, clients or projects than the account's plan allows.
 * Nothing is uploaded and nothing is deleted. Upgrade opens the website;
 * "I've upgraded" asks again and starts the sync once it fits; "Not now"
 * signs out, and the app keeps working on this device as before.
 *
 * With no kinds the plan could not be read at all: the upload waits all the
 * same, and "Try again" asks once more.
 *
 * It has to be answered: no `close` is wired.
 */
const props = defineProps<{ kinds: LimitedKind[] }>()

const plan = usePlanStore()
const account = useAccountStore()
const { t } = useI18n()
const working = ref(false)
const stillLimited = ref(false)
const failed = ref<string | null>(null)

const unread = computed(() => props.kinds.length === 0)
const what = computed(() => props.kinds.map((kind) => t(`plan.kinds.${kind}`)).join(', '))

function upgrade(): void {
  if (plan.upgradeUrl) void openExternal(plan.upgradeUrl)
}

async function upgraded(): Promise<void> {
  working.value = true
  stillLimited.value = false
  failed.value = null
  try {
    const wasUnread = unread.value
    const started = await plan.retryBlockedUpload()
    // still unread, the line saying so stays; "not changed yet" is for a plan that was read
    stillLimited.value = !started && !wasUnread && !unread.value
  } catch (e) {
    failed.value = t('plan.uploadFailed', { error: e instanceof Error ? e.message : String(e) })
  } finally {
    working.value = false
  }
}

async function notNow(): Promise<void> {
  working.value = true
  failed.value = null
  try {
    await plan.dropBlockedUpload()
    await account.signOut()
  } finally {
    working.value = false
  }
}
</script>

<template>
  <AppDialog max-width="480px" :z-index="ALERT_LAYER" data-test="plan-over-limit">
    <template v-if="unread">
      <DialogTitle as="h2">{{ $t('plan.unreadTitle') }}</DialogTitle>
      <p data-test="plan-over-unread">{{ $t('plan.unread') }}</p>
    </template>
    <template v-else>
      <DialogTitle as="h2">{{ $t('plan.overLimitTitle') }}</DialogTitle>
      <p>{{ $t('plan.overLimitIntro', { what }) }}</p>
      <p class="muted">{{ $t('plan.overLimitSafe') }}</p>
    </template>
    <p v-if="stillLimited" class="muted" role="status">{{ $t('plan.stillLimited') }}</p>
    <p v-if="failed" class="error" role="alert" data-test="plan-over-failed">{{ failed }}</p>
    <div class="actions">
      <button
        type="button"
        class="secondary"
        data-test="plan-over-not-now"
        :disabled="working"
        @click="notNow"
      >
        {{ $t('plan.overLimitNotNow') }}
      </button>
      <button
        v-if="unread"
        type="button"
        class="primary"
        data-test="plan-over-retry"
        :disabled="working"
        @click="upgraded"
      >
        {{ $t('plan.retry') }}
      </button>
      <template v-else-if="plan.upgradeUrl">
        <button
          type="button"
          class="secondary"
          data-test="plan-over-upgraded"
          :disabled="working"
          @click="upgraded"
        >
          {{ $t('plan.upgraded') }}
        </button>
        <button type="button" class="primary" data-test="plan-over-upgrade" @click="upgrade">
          {{ $t('plan.upgrade') }}
        </button>
      </template>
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
