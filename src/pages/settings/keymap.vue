<script setup lang="ts">
import KeymapEditor from '@/components/KeymapEditor.vue'
import { useCommandRegistry } from '@/composables/useKeymap'
import { isTauri } from '@/storage'

// registry only — App.vue owns the single installed dispatcher
const { commands } = useCommandRegistry()
// the web leaves out what only the desktop app can do (quit, the Issues panel)
const desktop = isTauri()
const commandList = [...commands.values()]
  .filter((c) => desktop || !c.desktopOnly)
  .map((c) => ({ id: c.id, labelKey: c.labelKey }))
</script>

<template>
  <!-- KeymapEditor renders its own heading and table, so no SettingRow here -->
  <section class="section stack" data-setting="keymap">
    <KeymapEditor :commands="commandList" />
  </section>
</template>
