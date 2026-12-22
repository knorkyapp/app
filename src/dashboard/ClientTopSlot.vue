<script setup lang="ts">
import { computed, defineAsyncComponent, watch } from 'vue'
import { useAccountStore } from '@/stores/account'
import { useDashboardStore } from '@/stores/dashboard'
import { usePlanStore } from '@/stores/plan'
import { GRID_ROW_PX } from './widget'

// The top of a client's page: the dashboard widget the user pinned there,
// showing this client's numbers, or else what the page passes in (the goal
// card). Pinned widgets need the dashboard, so the plan's AI chat and an
// account; without them the page looks as it always did.
const props = defineProps<{ clientId: string }>()
// with its charts over a megabyte: loaded only where a widget is pinned. The box
// around it holds its height meanwhile, so the tasks below do not jump.
const WidgetFrame = defineAsyncComponent(() => import('./WidgetFrame.vue'))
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
  <div v-if="widget" :style="{ height: `${widget.layout.h * GRID_ROW_PX}px` }">
    <WidgetFrame
      :widget="widget"
      :client-id="props.clientId"
      pinnable
      pinned
      :style="{ height: '100%' }"
      data-test="client-slot-widget"
      @pin="dashboard.setClientSlot(null)"
    />
  </div>
  <slot v-else />
</template>
