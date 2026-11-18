<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { DownloadCloud } from '@lucide/vue'
import { useUpdateStore } from '@/stores/update'
import { useIsPhone } from '@/composables/useIsPhone'
import BaseButton from '@/components/ui/BaseButton.vue'

// A new desktop version, at the bottom of the window: announced (click to
// download), downloading, ready (click to restart into it), installing.
// Nothing downloads or restarts on its own, unless the user chose automatic
// downloads; an ignored ready update installs when the app is quit.
const updates = useUpdateStore()
const isPhone = useIsPhone()
const { t } = useI18n()

const item = computed(() => {
  const view = updates.view
  switch (view.state) {
    case 'available': {
      const full = t('update.available', { version: view.version })
      return {
        text: isPhone.value ? t('update.availableShort') : full,
        label: full,
        title: t('update.availableTitle', { version: view.version }),
        busy: false,
        act: () => updates.download(),
      }
    }
    case 'downloading':
      return { text: t('update.downloading'), label: t('update.downloading'), busy: true }
    case 'ready':
      return {
        text: isPhone.value ? t('update.readyShort') : t('update.ready'),
        label: t('update.ready'),
        title: t('update.readyTitle', { version: view.version }),
        busy: false,
        act: () => updates.install(),
      }
    case 'installing':
      return { text: t('update.installing'), label: t('update.installing'), busy: true }
    default:
      return null
  }
})
</script>

<template>
  <BaseButton
    v-if="item"
    variant="plain"
    class="update"
    data-test="update-status"
    :data-state="updates.view.state"
    :disabled="item.busy"
    :title="item.title ?? item.label"
    :aria-label="item.label"
    @click="item.act?.()"
  >
    <DownloadCloud :size="14" aria-hidden="true" />
    {{ item.text }}
  </BaseButton>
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
