<script setup lang="ts">
import { useSettingsStore } from '@/stores/settings'
import SettingRow from '@/components/settings/SettingRow.vue'
import SettingsSubsections from '@/components/settings/SettingsSubsections.vue'
import BaseSwitch from '@/components/ui/BaseSwitch.vue'

// Settings → Integrations: each service has a section of its own (the tree
// lists them, and so does this page). Here only what is the same for all.
const settings = useSettingsStore()
</script>

<template>
  <section class="section stack">
    <h2>{{ $t('integrations.title') }}</h2>
    <p class="muted intro">{{ $t('integrations.intro') }}</p>

    <SettingsSubsections parent="integrations" />

    <!-- what connecting an issue does to a task, the same act whichever
         service answered -->
    <SettingRow
      id="strip-issue-reference"
      label-key="integrations.stripReference"
      desc-key="integrations.stripReferenceDesc"
    >
      <BaseSwitch v-model="settings.stripIssueReference" data-test="strip-issue-reference" />
    </SettingRow>
  </section>
</template>

<style scoped>
.intro {
  margin: calc(-1 * var(--space-2)) 0 0;
  max-width: 60ch;
  font-size: 0.85rem;
}
</style>
