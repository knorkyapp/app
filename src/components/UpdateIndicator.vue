<script setup lang="ts">
import { computed } from 'vue'
import { DownloadCloud } from '@lucide/vue'
import { useUpdateStore } from '@/stores/update'
import { useIsPhone } from '@/composables/useIsPhone'

// A downloaded update, waiting for the user's restart. Nothing restarts on its
// own; an ignored update installs when the app is quit.
const updates = useUpdateStore()
const isPhone = useIsPhone()
const ready = computed(() => (updates.view.state === 'ready' ? updates.view : null))
const installing = computed(() => updates.view.state === 'installing')
</script>

<template>
  <button
    v-if="ready || installing"
    class="update"
    data-test="update-ready"
    :disabled="installing"
    :title="ready ? $t('update.readyTitle', { version: ready.version }) : $t('update.installing')"
    :aria-label="ready ? $t('update.ready') : $t('update.installing')"
    @click="updates.install()"
  >
    <DownloadCloud :size="14" aria-hidden="true" />
    <template v-if="installing">{{ $t('update.installing') }}</template>
    <template v-else>{{ isPhone ? $t('update.readyShort') : $t('update.ready') }}</template>
  </button>
</template>

<style scoped>
/* StatusBar's .sb-item is scoped to it, so its look is repeated here */
.update {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  gap: var(--space-1);
  height: 20px;
  padding: 0 var(--space-1);
  border: none;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--primary);
  font-weight: 600;
  line-height: 1;
  cursor: pointer;
  transition: background 0.12s ease;
}
.update:hover:not(:disabled) {
  background: var(--surface-hover);
}
.update:disabled {
  color: var(--text-muted);
  cursor: default;
}
</style>
