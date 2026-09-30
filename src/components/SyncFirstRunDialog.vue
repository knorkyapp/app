<script setup lang="ts">
import { ref } from 'vue'

/**
 * The first-sync question: this device and the account both hold data.
 *
 * Three answers normally — merge, keep the server's copy, or stay signed in
 * without syncing. After an account switch (`switchedFrom` names the
 * previous account) merging is not offered: the server refuses rows that
 * belong to somebody else. Keeping the server's copy deletes this device's
 * data, so it asks a second time before it emits.
 */
defineProps<{
  switchedFrom: string | null
  busy?: boolean
}>()
const emit = defineEmits<{ choose: [choice: 'upload' | 'discard' | null] }>()

const confirming = ref(false)
</script>

<template>
  <div class="overlay">
    <div class="dialog card stack" role="dialog" aria-modal="true" data-test="firstrun-dialog">
      <template v-if="!confirming">
        <h2>
          {{ switchedFrom ? $t('sync.firstRun.switchedTitle') : $t('sync.firstRun.title') }}
        </h2>
        <p v-if="switchedFrom">
          {{ $t('sync.firstRun.switchedIntro', { previous: switchedFrom }) }}
        </p>
        <p v-else class="muted">{{ $t('sync.firstRun.intro') }}</p>

        <div class="choices">
          <button
            v-if="!switchedFrom"
            type="button"
            class="secondary choice"
            data-test="firstrun-upload"
            :disabled="busy"
            @click="emit('choose', 'upload')"
          >
            <span class="choice-label">{{ $t('sync.firstRun.upload') }}</span>
            <span class="choice-desc">{{ $t('sync.firstRun.uploadDesc') }}</span>
          </button>
          <button
            type="button"
            class="secondary choice"
            data-test="firstrun-discard"
            :disabled="busy"
            @click="confirming = true"
          >
            <span class="choice-label">{{ $t('sync.firstRun.discard') }}</span>
            <span class="choice-desc">{{ $t('sync.firstRun.discardDesc') }}</span>
          </button>
          <button
            type="button"
            class="secondary choice"
            data-test="firstrun-cancel"
            :disabled="busy"
            @click="emit('choose', null)"
          >
            <span class="choice-label">{{ $t('sync.firstRun.cancel') }}</span>
            <span class="choice-desc">{{ $t('sync.firstRun.cancelDesc') }}</span>
          </button>
        </div>
      </template>

      <template v-else>
        <h2>{{ $t('sync.firstRun.confirmTitle') }}</h2>
        <p class="muted">{{ $t('sync.firstRun.confirmMessage') }}</p>
        <div class="actions">
          <button
            type="button"
            class="secondary"
            data-test="firstrun-back"
            :disabled="busy"
            @click="confirming = false"
          >
            {{ $t('sync.firstRun.back') }}
          </button>
          <button
            type="button"
            class="danger"
            data-test="firstrun-confirm"
            :disabled="busy"
            @click="emit('choose', 'discard')"
          >
            {{ $t('sync.firstRun.confirmDiscard') }}
          </button>
        </div>
      </template>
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
  max-width: 480px;
  width: calc(100% - var(--space-8));
}
.dialog p {
  margin: 0;
}
.choices {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}
/* A choice is a button that explains itself: its name, then what it does. */
.choice {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: var(--space-1);
  text-align: left;
}
.choice:hover:not(:disabled) {
  background: var(--surface-hover);
  filter: none;
}
.choice-desc {
  font-weight: 400;
  font-size: 0.85rem;
  color: var(--text-muted);
}
.actions {
  display: flex;
  justify-content: flex-end;
  gap: var(--space-2);
}
button.danger {
  background: var(--danger);
  border-color: var(--danger);
  color: #fff;
}
</style>
