<script setup lang="ts">
import { computed, watch } from 'vue'
import { useAccountStore } from '@/stores/account'
import { useDashboardStore } from '@/stores/dashboard'
import { usePlanStore } from '@/stores/plan'
import WidgetFrame from './WidgetFrame.vue'
import { GRID_ROW_PX } from './widget'

// The top of a client's page: the dashboard widget the user pinned there,
// showing this client's numbers, or else what the page passes in (the goal
// card). Pinned widgets need the dashboard, so the plan's AI chat and an
// account; without them the page looks as it always did.
const props = defineProps<{ clientId: string }>()
const dashboard = useDashboardStore()
const account = useAccountStore()
const plan = usePlanStore()

const shown = computed(() => plan.aiChat && account.signedIn)
watch(
  shown,
  (on) => {
    if (on && !dashboard.loaded) void dashboard.load()
  },
  { immediate: true },
)
const widget = computed(() => (shown.value ? dashboard.clientSlotWidget : null))
</script>

<template>
  <WidgetFrame
    v-if="widget"
    :widget="widget"
    :client-id="props.clientId"
    pinnable
    pinned
    :style="{ height: `${widget.layout.h * GRID_ROW_PX}px` }"
    data-test="client-slot-widget"
    @pin="dashboard.setClientSlot(null)"
  />
  <slot v-else />
</template>
