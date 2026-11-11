<script setup lang="ts">
import { computed } from 'vue'
import { usePlanStore } from '@/stores/plan'
import { openExternal } from '@/utils/openExternal'
import SettingRow from '@/components/settings/SettingRow.vue'

// Settings → Account: the account's plan as the server names it, with the
// way to change it. Limited, that is the upgrade page; otherwise managing the
// subscription. A server that sends neither link (a self-hosted one) gets no
// row: there is nothing to buy there.
const plan = usePlanStore()

const shown = computed(() => plan.answer !== null && (plan.upgradeUrl || plan.manageUrl))
// Upgrading is the page's one primary action; managing a plan is not.
const link = computed(() =>
  plan.limited && plan.upgradeUrl
    ? { url: plan.upgradeUrl, key: 'plan.upgrade', primary: true }
    : plan.manageUrl
      ? { url: plan.manageUrl, key: 'plan.manage', primary: false }
      : null,
)
</script>

<template>
  <SettingRow
    v-if="shown"
    id="account-plan"
    label-key="plan.rowLabel"
    desc-key="plan.rowHint"
    as="div"
  >
    <span class="plan-name" data-test="account-plan-name">{{
      plan.label ?? $t('plan.unnamed')
    }}</span>
    <button
      type="button"
      class="secondary"
      data-test="account-plan-check"
      :disabled="plan.checking"
      @click="plan.check()"
    >
      {{ $t('plan.checkAgain') }}
    </button>
    <button
      v-if="link"
      type="button"
      :class="{ secondary: !link.primary }"
      data-test="account-plan-link"
      @click="openExternal(link.url)"
    >
      {{ $t(link.key) }}
    </button>
  </SettingRow>
</template>

<style scoped>
.plan-name {
  font-weight: 600;
}
</style>
