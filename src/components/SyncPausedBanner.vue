<script setup lang="ts">
import { computed } from 'vue'
import { CloudAlert, Info } from '@lucide/vue'
import { useAccountStore } from '@/stores/account'
import { useSyncStore } from '@/stores/sync'
import { useUiStore } from '@/stores/ui'
import { isTauri } from '@/storage'

// Across the app while the sync server refuses this build's protocol: every
// change made meanwhile stays on this device, and one line in the status bar
// is easy to miss for days. On the desktop an old app is behind, and its user
// updates it. The web app is always the newest page, so there the server is
// the one behind, mid-deploy: a calm hint, with nothing to do.
const account = useAccountStore()
const sync = useSyncStore()
const ui = useUiStore()

const paused = computed(() => account.signedIn && sync.status?.state === 'paused')
const pending = computed(() => sync.status?.pending ?? 0)
const web = !isTauri()
</script>

<template>
  <div v-if="paused && web" class="paused hint" role="status" data-test="sync-paused-banner">
    <Info :size="16" class="icon" aria-hidden="true" />
    <span class="text">{{ $t('sync.pausedBanner.webText') }}</span>
  </div>
  <div v-else-if="paused" class="paused" role="alert" data-test="sync-paused-banner">
    <CloudAlert :size="16" class="icon" aria-hidden="true" />
    <span class="text">
      <strong>{{ $t('sync.pausedBanner.title') }}</strong>
      {{ $t('sync.pausedBanner.text') }}
      <span data-test="sync-paused-waiting">{{ $t('sync.pausedBanner.waiting', pending) }}</span>
    </span>
    <span class="actions">
      <button
        type="button"
        class="secondary"
        data-test="sync-paused-details"
        @click="ui.openSyncPanel()"
      >
        {{ $t('sync.pausedBanner.details') }}
      </button>
    </span>
  </div>
</template>

<style scoped>
/* The demo banner's shape: a strip above the page, red for something to act on,
   the soft primary for a hint. */
.paused {
  flex: none;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2) var(--space-3);
  padding: var(--space-2) var(--space-4);
  border-bottom: 1px solid var(--border);
  border-radius: var(--radius-lg) var(--radius-lg) 0 0;
  background: color-mix(in srgb, var(--danger) 10%, var(--surface));
  color: var(--text);
  font-size: 0.85rem;
}
.icon {
  flex: none;
  color: var(--danger);
}
.hint {
  background: var(--primary-soft);
}
.hint .icon {
  color: var(--primary);
}
.text {
  flex: 1 1 16rem;
  min-width: 0;
}
.actions {
  display: flex;
  gap: var(--space-2);
  margin-left: auto;
}
.actions button {
  padding: var(--space-1) var(--space-3);
  white-space: nowrap;
}
</style>
