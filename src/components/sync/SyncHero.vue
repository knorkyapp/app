<script setup lang="ts">
import { computed } from 'vue'
import { CloudAlert, CloudCheck, CloudOff, CloudUpload, RefreshCw } from '@lucide/vue'
import { useSyncStore } from '@/stores/sync'
import { useSyncStatusLabel } from '@/composables/useSyncStatusLabel'
import { explain } from '@/sync/explain'
import BaseButton from '@/components/ui/BaseButton.vue'

// The status in big: what it is, what it means, and what to do about it.
const emit = defineEmits<{ leave: [] }>()
const sync = useSyncStore()
const label = useSyncStatusLabel()

const explanation = computed(() => (sync.status ? explain(sync.status) : null))
const params = computed(() => ({
  count: sync.status?.pending ?? 0,
  owner: sync.status?.message ?? '',
}))

const icon = computed(() => {
  switch (label.value?.tone) {
    case 'ok':
      return CloudCheck
    case 'busy':
      return RefreshCw
    case 'alert':
      return CloudAlert
    default:
      return sync.status?.state === 'online' ? CloudUpload : CloudOff
  }
})
</script>

<template>
  <section
    v-if="label && explanation"
    class="hero"
    :class="label.tone"
    data-test="sync-hero"
    aria-live="polite"
  >
    <span class="badge" aria-hidden="true">
      <component :is="icon" :size="26" :class="{ spin: label.tone === 'busy' }" />
    </span>
    <div class="words">
      <h3 data-test="sync-hero-label">{{ label.text }}</h3>
      <p data-test="sync-hero-explain">
        {{ $t(`syncPanel.explain.${explanation.explain}`, params) }}
      </p>
      <p v-if="explanation.advice" class="advice" data-test="sync-hero-advice">
        {{ $t(`syncPanel.advice.${explanation.advice}`) }}
      </p>
      <div v-if="explanation.action" class="actions">
        <BaseButton
          v-if="explanation.action === 'resync'"
          variant="primary"
          data-test="sync-hero-resync"
          :disabled="sync.resyncBusy"
          @click="sync.resync()"
        >
          {{ $t('sync.resyncFromServer') }}
        </BaseButton>
        <RouterLink
          v-else
          to="/settings/account"
          class="link-btn"
          data-test="sync-hero-account"
          @click="emit('leave')"
        >
          {{ $t('syncPanel.openAccount') }}
        </RouterLink>
      </div>
      <p v-if="sync.resyncError" class="error" role="alert">{{ sync.resyncError }}</p>
    </div>
  </section>
</template>

<style scoped>
.hero {
  --tone: var(--text-muted);
  display: flex;
  gap: var(--space-3);
  padding: var(--space-4);
  border: 1px solid var(--border);
  border-left: 4px solid var(--tone);
  border-radius: var(--radius);
  background: color-mix(in srgb, var(--tone) 7%, var(--surface));
}
.hero.ok {
  --tone: var(--success);
}
.hero.busy {
  --tone: var(--primary);
}
.hero.alert {
  --tone: var(--danger);
}
.badge {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 48px;
  height: 48px;
  border-radius: 50%;
  background: color-mix(in srgb, var(--tone) 16%, var(--surface));
  color: var(--tone);
}
.words {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
}
h3 {
  margin: 0;
  font-size: 1.05rem;
}
p {
  margin: 0;
  overflow-wrap: anywhere;
}
.advice {
  color: var(--text-muted);
}
.actions {
  margin-top: var(--space-2);
}
/* a link that reads as the secondary button it acts as */
.link-btn {
  display: inline-block;
  padding: var(--space-2) var(--space-4);
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--surface);
  color: var(--text);
  font-weight: 600;
  text-decoration: none;
}
.link-btn:hover {
  background: var(--surface-hover);
}
.error {
  color: var(--danger);
  font-size: 0.85rem;
}
.spin {
  animation: hero-spin 1s linear infinite;
}
@keyframes hero-spin {
  to {
    transform: rotate(360deg);
  }
}
@media (prefers-reduced-motion: reduce) {
  .spin {
    animation: none;
  }
}
</style>
