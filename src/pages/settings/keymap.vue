<script setup lang="ts">
import KeymapEditor from '@/components/KeymapEditor.vue'
import { useCommandRegistry } from '@/composables/useKeymap'

// registry only — App.vue owns the single installed dispatcher
const { commands } = useCommandRegistry()
const commandList = [...commands.values()].map((c) => ({ id: c.id, labelKey: c.labelKey }))
</script>

<template>
  <!-- KeymapEditor renders its own heading and table, so no SettingRow here -->
  <section class="section stack" data-setting="keymap">
    <KeymapEditor :commands="commandList" />
  </section>
</template>
