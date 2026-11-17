<script setup lang="ts">
import { computed, ref } from 'vue'
import { DialogTitle } from 'reka-ui'
import AppDialog from '@/components/ui/AppDialog.vue'
import { ALERT_LAYER } from '@/components/ui/layers'
import { useSyncStore } from '@/stores/sync'
import BaseButton from '@/components/ui/BaseButton.vue'

/**
 * The guard in front of anything that stops sync while changes still wait
 * to upload — signing out, resyncing, rebuilding the database. Rust refused
 * with `PENDING:<n>`; this offers the two ways on:
 *
 * - *Upload first*: stay open, count the live queue down, and allow the
 *   action once nothing is waiting (`proceed`, which retries it unforced);
 * - *… anyway*: `force`, which keeps the waiting changes in the not-saved
 *   list on this device rather than dropping them.
 *
 * Escape cancels; a click on the backdrop does not, as before.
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
  <AppDialog
    max-width="440px"
    :z-index="ALERT_LAYER"
    :backdrop-closes="false"
    overlay-test="pending-overlay"
    data-test="pending-dialog"
    @close="emit('cancel')"
  >
    <DialogTitle as="h2">{{ $t('sync.pending.title') }}</DialogTitle>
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
      <BaseButton data-test="pending-cancel" @click="emit('cancel')">
        {{ $t('common.cancel') }}
      </BaseButton>
      <BaseButton
        variant="outline"
        data-test="pending-force"
        :disabled="busy"
        @click="emit('force')"
      >
        {{ $t(forceKey) }}
      </BaseButton>
      <BaseButton
        v-if="!waiting"
        variant="primary"
        data-test="pending-upload-first"
        :disabled="busy"
        @click="waiting = true"
      >
        {{ $t('sync.pending.uploadFirst') }}
      </BaseButton>
      <BaseButton
        v-else
        variant="primary"
        data-test="pending-proceed"
        :disabled="busy || live > 0"
        @click="emit('proceed')"
      >
        {{ $t(proceedKey) }}
      </BaseButton>
    </div>
  </AppDialog>
</template>

<style scoped>
h2,
p {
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
