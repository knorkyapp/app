<script setup lang="ts">
import { computed, ref } from 'vue'
import { useSyncStore } from '@/stores/sync'
import { useAccountStore } from '@/stores/account'
import { useSettingsStore } from '@/stores/settings'
import { isTauri } from '@/storage'
import { formatRelativeTime } from '@/utils/datetime'
import SyncHero from './SyncHero.vue'
import SyncServerCheck from './SyncServerCheck.vue'
import SyncTimeline from './SyncTimeline.vue'

// Sync in plain words: the status, a few numbers, the account, a connection
// test, and what happened since the app started. The server's address is
// expert mode's.
const emit = defineEmits<{ leave: [] }>()
const sync = useSyncStore()
const account = useAccountStore()
const settings = useSettingsStore()

// read when the panel opens: "5 minutes ago" only has to be right then
const openedAt = ref(Date.now())
const lastSynced = computed(() => {
  const at = sync.status?.lastSyncedAt
  return at ? formatRelativeTime(at, settings.locale, new Date(openedAt.value)) : null
})
const platform = isTauri() ? 'desktop' : 'web'
</script>

<template>
  <div class="overview" data-test="sync-overview">
    <SyncHero @leave="emit('leave')" />

    <dl class="tiles">
      <div class="tile" data-test="sync-tile-pending">
        <dt>{{ $t('syncPanel.tiles.pending') }}</dt>
        <dd class="number">{{ sync.status?.pending ?? 0 }}</dd>
      </div>
      <div
        class="tile"
        :class="{ alert: (sync.status?.rejections ?? 0) > 0 }"
        data-test="sync-tile-rejected"
      >
        <dt>{{ $t('syncPanel.tiles.rejected') }}</dt>
        <dd class="number">
          {{ sync.status?.rejections ?? 0 }}
          <RouterLink
            v-if="(sync.status?.rejections ?? 0) > 0"
            to="/settings/account#sync-rejections"
            class="more"
            @click="emit('leave')"
          >
            {{ $t('syncPanel.tiles.showRejected') }}
          </RouterLink>
        </dd>
      </div>
      <div class="tile" data-test="sync-tile-last">
        <dt>{{ $t('syncPanel.tiles.lastSynced') }}</dt>
        <dd>{{ lastSynced ?? $t('syncPanel.never') }}</dd>
      </div>
      <div class="tile" data-test="sync-tile-device">
        <dt>{{ $t('syncPanel.tiles.device') }}</dt>
        <dd>{{ $t(`syncPanel.platform.${platform}`) }}</dd>
      </div>
    </dl>

    <dl class="facts">
      <div>
        <dt>{{ $t('syncPanel.account') }}</dt>
        <dd data-test="sync-account">{{ account.label ?? $t('syncPanel.facts.unknown') }}</dd>
      </div>
    </dl>

    <SyncServerCheck />

    <SyncTimeline :events="sync.events" />
  </div>
</template>

<style scoped>
.overview {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
}
.tiles {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--space-2);
  margin: 0;
}
.tile {
  padding: var(--space-3);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background: var(--bg);
  min-width: 0;
}
.tile.alert {
  border-color: color-mix(in srgb, var(--danger) 45%, var(--border));
}
.tile.alert .number {
  color: var(--danger);
}
dt {
  color: var(--text-muted);
  font-size: 0.78rem;
  font-weight: 600;
}
dd {
  margin: 2px 0 0;
  overflow-wrap: anywhere;
}
.number {
  display: flex;
  align-items: baseline;
  gap: var(--space-2);
  font-size: 1.4rem;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}
.more {
  font-size: 0.82rem;
  font-weight: 600;
}
.facts {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  margin: 0;
}
</style>
