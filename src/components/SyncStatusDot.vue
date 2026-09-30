<script setup lang="ts">
import type { SyncTone } from '@/composables/useSyncStatusLabel'

/**
 * The dot in front of a sync status label (status bar, Settings → Account):
 * muted when synced, `--primary` while moving data, hollow when nothing is
 * wrong but not up to date, `--danger` when the user has to act.
 */
defineProps<{ tone: SyncTone }>()
</script>

<template>
  <span class="sync-dot" :class="tone" aria-hidden="true" data-test="sync-dot" />
</template>

<style scoped>
.sync-dot {
  display: inline-block;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--text-muted);
  flex: none;
}
.busy {
  background: var(--primary);
}
.quiet {
  background: transparent;
  box-shadow: inset 0 0 0 1px var(--text-muted);
}
.alert {
  background: var(--danger);
}
</style>
