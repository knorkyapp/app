<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useUpdateStore } from '@/stores/update'
import SettingRow from '@/components/settings/SettingRow.vue'
import BaseButton from '@/components/ui/BaseButton.vue'

// Desktop only (the page shows it under isTauri): the running version, a
// check on request, the download of an announced version, and the restart
// once it is downloaded.
const updates = useUpdateStore()
const { t } = useI18n()

const result = computed(() => {
  const view = updates.view
  if (view.state === 'downloading') return t('update.found', { version: view.version })
  const last = updates.lastCheck
  if (!last || last.kind === 'found') return null
  if (last.kind === 'upToDate') return t('update.upToDate')
  if (last.kind === 'off') return t('update.off')
  return t('update.failed', { error: last.error })
})
</script>

<template>
  <SettingRow id="app-update" label-key="update.label" desc-key="update.desc" as="div">
    <span class="update-row">
      <span class="muted" data-test="update-version">
        {{ $t('update.version', { version: updates.currentVersion ?? '…' }) }}
      </span>
      <BaseButton
        v-if="updates.view.state === 'ready'"
        variant="primary"
        data-test="update-restart"
        @click="updates.install()"
      >
        {{ $t('update.restart') }}
      </BaseButton>
      <BaseButton
        v-if="updates.view.state === 'available'"
        variant="primary"
        data-test="update-download"
        @click="updates.download()"
      >
        {{ $t('update.download') }}
      </BaseButton>
      <BaseButton
        v-if="updates.view.state !== 'ready'"
        data-test="update-check"
        :disabled="
          updates.checking || (updates.view.state !== 'idle' && updates.view.state !== 'available')
        "
        @click="updates.check(true)"
      >
        {{ updates.checking ? $t('update.checking') : $t('update.check') }}
      </BaseButton>
      <span v-if="result" class="muted small" role="status" data-test="update-result">
        {{ result }}
      </span>
    </span>
  </SettingRow>
</template>

<style scoped>
.update-row {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: var(--space-2);
}
</style>
