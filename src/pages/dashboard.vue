<script setup lang="ts">
import { onMounted } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { Sparkles } from '@lucide/vue'
import DashboardGrid from '@/dashboard/DashboardGrid.vue'
import { useAiChatAvailability } from '@/composables/useAiChatAvailability'
import { useScopeInAddress } from '@/composables/useScopeInAddress'
import { AI_CHAT_PANEL_ID } from '@/panels/registry'
import { useClientsStore } from '@/stores/clients'
import { useDashboardStore } from '@/stores/dashboard'
import BaseButton from '@/components/ui/BaseButton.vue'
import ReportScopeBoxes from '@/components/reports/ReportScopeBoxes.vue'
import { provideDashboardScope } from '@/dashboard/data/dashboardScope'

// The dashboard the AI chat builds: the widgets from the synced table, in a
// grid the user arranges. Shown wherever the account has them, the web too;
// only the chat that adds them is desktop-only.
const dashboard = useDashboardStore()
const clients = useClientsStore()
const chat = useAiChatAvailability()
const route = useRoute()
const router = useRouter()

// the Reports page's workspace / client / project boxes, in the address the
// same way; every widget shows only the time inside them
const { scope, pick } = useScopeInAddress()
provideDashboardScope(scope)

onMounted(() => Promise.all([dashboard.load(), clients.loadAll()]))

function openChat(): void {
  void router.replace({ path: route.path, query: { ...route.query, panel: AI_CHAT_PANEL_ID } })
}
</script>

<template>
  <div class="page stack" data-test="dashboard-page">
    <div class="dashboard-head">
      <h1>{{ $t('aiChat.dashboard.title') }}</h1>
      <BaseButton v-if="chat.shown.value" data-test="dashboard-open-chat" @click="openChat">
        <Sparkles :size="14" />
        {{ $t('aiChat.dashboard.openChat') }}
      </BaseButton>
    </div>
    <ReportScopeBoxes v-if="dashboard.widgets.length" :scope="scope" @pick="pick" />
    <p v-if="dashboard.failed" class="muted" role="alert" data-test="dashboard-failed">
      {{ $t('aiChat.dashboard.failed') }}
    </p>
    <p
      v-else-if="dashboard.loaded && !dashboard.widgets.length"
      class="muted"
      data-test="dashboard-empty"
    >
      {{ $t('aiChat.dashboard.empty') }}
    </p>
    <DashboardGrid
      v-else
      :widgets="dashboard.widgets"
      removable
      :pinned-id="dashboard.clientSlotWidget?.id ?? null"
      @move="dashboard.move"
      @remove="dashboard.remove"
      @pin="(id: string, on: boolean) => dashboard.setClientSlot(on ? id : null)"
    />
  </div>
</template>

<style scoped>
.dashboard-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
  flex-wrap: wrap;
}
.dashboard-head h1 {
  margin: 0;
}
</style>
