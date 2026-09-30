<script setup lang="ts">
import { computed, ref } from 'vue'
import { useSyncStore } from '@/stores/sync'

/**
 * The guard in front of anything that stops sync while changes still wait
 * to upload — signing out, resyncing, rebuilding the database. Rust refused
 * with `PENDING:<n>`; this offers the two ways on:
 *
 * - *Upload first*: stay open, count the live queue down, and allow the
 *   action once nothing is waiting (`proceed`, which retries it unforced);
 * - *… anyway*: `force`, which keeps the waiting changes in the not-saved
 *   list on this device rather than dropping them.
 */
const props = defineProps<{
  action: 'signOut' | 'resync' | 'rebuild'
  /** The count the refusal carried; the live count takes over once waiting. */
  pending: number
  busy?: boolean
}>()
const emit = defineEmits<{ proceed: []; force: []; cancel: [] }>()

const sync = useSyncStore()
const waiting = ref(false)

const live = computed(() =>
  waiting.value ? (sync.status?.pending ?? props.pending) : props.pending,
)
// Only a connected sync is actually uploading; offline, stuck, paused or
// signed-out-of-the-server it waits, and saying "Uploading…" would lie.
const uploading = computed(() => {
  const state = sync.status?.state
  return state === 'online' || state === 'connecting'
})
const proceedKey = computed(() => `sync.pending.${props.action}`)
const forceKey = computed(() => `sync.pending.${props.action}Force`)
</script>

<template>
  <div class="overlay" data-test="pending-overlay" @keyup.escape="emit('cancel')">
    <div class="dialog card stack" role="dialog" aria-modal="true" data-test="pending-dialog">
      <h2>{{ $t('sync.pending.title') }}</h2>
      <p>{{ $t('sync.pending.message', pending) }}</p>
      <p class="muted">{{ $t('sync.pending.forceDesc', { force: $t(forceKey) }) }}</p>

      <p
        v-if="waiting"
        class="progress"
        role="status"
        aria-live="polite"
        data-test="pending-progress"
      >
        <template v-if="live === 0">{{ $t('sync.pending.uploaded') }}</template>
        <template v-else-if="uploading">{{ $t('sync.pending.uploading', live) }}</template>
        <template v-else>{{ $t('sync.pending.waitingNote') }}</template>
      </p>

      <div class="actions">
        <button type="button" class="secondary" data-test="pending-cancel" @click="emit('cancel')">
          {{ $t('common.cancel') }}
        </button>
        <button
          type="button"
          class="outline"
          data-test="pending-force"
          :disabled="busy"
          @click="emit('force')"
        >
          {{ $t(forceKey) }}
        </button>
        <button
          v-if="!waiting"
          type="button"
          data-test="pending-upload-first"
          :disabled="busy"
          @click="waiting = true"
        >
          {{ $t('sync.pending.uploadFirst') }}
        </button>
        <button
          v-else
          type="button"
          data-test="pending-proceed"
          :disabled="busy || live > 0"
          @click="emit('proceed')"
        >
          {{ $t(proceedKey) }}
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
/* The same overlay as ConfirmDialog: above menus, below toasts. */
.overlay {
  position: fixed;
  inset: 0;
  background: rgba(20, 28, 44, 0.45);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 95;
}
.dialog {
  max-width: 440px;
  width: calc(100% - var(--space-8));
}
.dialog p {
  margin: 0;
}
.progress {
  font-variant-numeric: tabular-nums;
  font-weight: 600;
}
.actions {
  display: flex;
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: var(--space-2);
}
</style>
