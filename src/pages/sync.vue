<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { useSettingsStore } from '@/stores/settings'
import { useBreadcrumbs } from '@/composables/useBreadcrumbs'
import SyncModeSwitch from '@/components/sync/SyncModeSwitch.vue'
import SyncOverview from '@/components/sync/SyncOverview.vue'
import SyncExpert from '@/components/sync/SyncExpert.vue'
import SyncVersion from '@/components/sync/SyncVersion.vue'

// The sync details as a page of their own: the same as the panel the sync
// button opens, with room to spare.
const { t } = useI18n()
const settings = useSettingsStore()

useBreadcrumbs(() => [{ label: t('syncPanel.title') }])
</script>

<template>
  <section class="page stack sync-page" data-test="sync-page">
    <header class="head">
      <h1>{{ $t('syncPanel.title') }}</h1>
      <SyncModeSwitch />
    </header>
    <SyncExpert v-if="settings.syncExpertMode" />
    <SyncOverview v-else />
    <SyncVersion />
  </section>
</template>

<style scoped>
.sync-page {
  max-width: 760px;
}
.head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
}
h1 {
  margin: 0;
}
</style>
