<script setup lang="ts">
import { ref } from 'vue'
import { isTauri } from '@/storage'
import { useViewStore } from '@/stores/view'
import { useWorkspacesStore } from '@/stores/workspaces'
import { usePlanStore } from '@/stores/plan'
import { isPlanLimitError } from '@/capabilities/planLimitError'
import type { ImportPreview } from '@/utils/importPreview'
import { getRepository } from '@/storage'
import { importSuperProductivity } from '@/utils/superProductivityImport'
import { createIssueLinkResolver } from '@/utils/issueLinkResolver'
import { createLinearProvider } from '@/integrations/issues/linearProvider'
import { createGithubProvider } from '@/integrations/issues/githubProvider'
import SettingRow from '@/components/settings/SettingRow.vue'
import BaseButton from '@/components/ui/BaseButton.vue'

const view = useViewStore()
// The backup page exists on desktop only (src/settings/tree.ts).
const desktop = isTauri()
const ws = useWorkspacesStore()
const plan = usePlanStore()

// Before anything is written: an import past the plan opens the upgrade window instead.
async function fitsThePlan(preview: ImportPreview): Promise<void> {
  await plan.refreshItems()
  plan.guardImport(preview)
}

const importFile = ref<HTMLInputElement | null>(null)
const importing = ref(false)
const importError = ref<string | null>(null)
// how many linked issues were left unlinked, or wait for their details; shown
// instead of reloading straight away, because a silent reload would hide it
const linksSkipped = ref(0)
const linksPending = ref(0)
// records handled so far, out of all the backup holds (the progress bar)
const progress = ref({ done: 0, total: 0 })

async function onImportFile(e: Event) {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = '' // allow re-selecting the same file
  if (!file) return
  importError.value = null
  // freeze the window while the import runs; on success we reload so the whole
  // app (sidebar, dashboard, timers) reflects the imported data
  importing.value = true
  progress.value = { done: 0, total: 0 }
  try {
    const raw = JSON.parse(await file.text())
    const repo = await getRepository()
    const workspaceId = view.selectedWorkspaceId ?? (await ws.ensureDefault()).id
    const resolveLink = createIssueLinkResolver({
      linear: createLinearProvider(),
      github: createGithubProvider(),
    })
    const summary = await importSuperProductivity(
      repo,
      raw,
      workspaceId,
      resolveLink,
      (done, total) => (progress.value = { done, total }),
      // signed out or unlimited, there is nothing to ask and nothing to re-read
      plan.limited ? fitsThePlan : undefined,
    )
    if (summary.linksSkipped === 0 && summary.linksPending === 0) {
      window.location.reload()
      return
    }
    linksSkipped.value = summary.linksSkipped
    linksPending.value = summary.linksPending
    importing.value = false
  } catch (err) {
    // unlock again on failure so the user can read the error and retry; the
    // upgrade window explains a refusal for the plan, and nothing was written
    if (!isPlanLimitError(err)) importError.value = (err as Error).message
    importing.value = false
  }
}

function reload() {
  window.location.reload()
}
</script>

<template>
  <section class="section stack">
    <h2>{{ $t('settings.import') }}</h2>
    <!-- Your own backup is restored, not imported: say where, since a backup
         file reads as something to import. -->
    <i18n-t
      v-if="desktop"
      keypath="settings.importOwnBackup"
      tag="p"
      class="muted own-backup"
      data-test="import-own-backup"
    >
      <template #link>
        <RouterLink to="/settings/backup">{{ $t('settings.backup') }}</RouterLink>
      </template>
    </i18n-t>
    <input
      ref="importFile"
      type="file"
      accept=".json,application/json"
      class="file-hidden"
      data-test="import-file"
      @change="onImportFile"
    />

    <SettingRow
      id="sp-import"
      label-key="settings.importSuperProductivity"
      desc-key="settings.importDesc"
      as="div"
    >
      <BaseButton data-test="import-choose" :disabled="importing" @click="importFile?.click()">
        {{ importing ? $t('settings.importing') : $t('settings.importChoose') }}
      </BaseButton>
    </SettingRow>
    <!-- the clock times are worked out, not read: src/utils/importDayTimes.ts -->
    <p class="muted times-hint" data-test="import-times-hint">
      {{ $t('settings.importTimesHint') }}
    </p>

    <p v-if="importError" class="error" data-test="import-error">
      {{ $t('settings.importFailed', { error: importError }) }}
    </p>

    <!-- the data is already written; only some issue links are missing or
         incomplete, so this is a note plus the reload the successful path does -->
    <div v-if="linksSkipped + linksPending > 0" class="stack" data-test="import-links-note">
      <p v-if="linksSkipped" class="muted" data-test="import-links-skipped">
        {{ $t('settings.importLinksSkipped', { count: linksSkipped }) }}
      </p>
      <p v-if="linksPending" class="muted" data-test="import-links-pending">
        {{ $t('settings.importLinksPending', { count: linksPending }) }}
      </p>
      <BaseButton data-test="import-continue" @click="reload()">
        {{ $t('settings.importContinue') }}
      </BaseButton>
    </div>

    <!-- full-window freeze while an import runs; the app reloads when it finishes -->
    <div
      v-if="importing"
      class="import-overlay"
      role="alertdialog"
      aria-modal="true"
      aria-busy="true"
      :aria-label="$t('settings.importing')"
      data-test="import-overlay"
    >
      <div class="import-box card stack">
        <strong>{{ $t('settings.importing') }}</strong>
        <progress
          class="import-progress"
          data-test="import-progress"
          :max="progress.total || 1"
          :value="progress.done"
        />
        <span class="muted small" data-test="import-progress-count">{{
          $t('settings.importProgress', progress)
        }}</span>
        <p class="muted small">{{ $t('settings.importFreezeHint') }}</p>
      </div>
    </div>
  </section>
</template>

<style scoped>
.own-backup,
.times-hint {
  margin: 0;
}
.file-hidden {
  display: none;
}
.import-overlay {
  position: fixed;
  inset: 0;
  z-index: 100;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(20, 28, 44, 0.55);
  backdrop-filter: blur(2px);
  cursor: progress;
}
.import-box {
  align-items: center;
  text-align: center;
  max-width: 320px;
  width: calc(100% - var(--space-8));
}
.import-progress {
  width: 100%;
  height: 8px;
  accent-color: var(--primary);
}
.small {
  font-size: 0.85rem;
  margin: var(--space-1) 0 0;
}
</style>
