<script setup lang="ts">
import { usePlanStore } from '@/stores/plan'
import PlanUpgradeDialog from './PlanUpgradeDialog.vue'
import PlanOverLimitDialog from './PlanOverLimitDialog.vue'

/** The plan's two windows, mounted once for the whole app. */
const plan = usePlanStore()
</script>

<template>
  <PlanOverLimitDialog v-if="plan.blockedUpload" :kinds="plan.blockedUpload.kinds" />
  <PlanUpgradeDialog
    v-else-if="plan.upgradeFor"
    :reason="plan.upgradeFor"
    @close="plan.closeUpgrade()"
  />
</template>
