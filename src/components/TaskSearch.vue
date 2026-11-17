<script setup lang="ts">
import { ref } from 'vue'
import { Search } from '@lucide/vue'
import AppTooltip from '@/components/ui/AppTooltip.vue'
import AppDialog from '@/components/ui/AppDialog.vue'
import CommandPalette from '@/components/palette/CommandPalette.vue'
import { PICKER_LAYER } from '@/components/ui/layers'
import { useUiStore } from '@/stores/ui'
import { useShortcut } from '@/composables/useShortcut'
import BaseButton from '@/components/ui/BaseButton.vue'

// ui.searchOpen is the single source of truth for whether the palette is
// open, so the toolbar button and the palette.open / search.open commands
// take exactly the same path
const ui = useUiStore()
const shortcut = useShortcut('palette.open')
const palette = ref<InstanceType<typeof CommandPalette> | null>(null)
</script>

<template>
  <div class="search">
    <AppTooltip :label="$t('search.title')" :shortcut="shortcut.text.value">
      <BaseButton
        variant="plain"
        class="icon-btn"
        data-test="open-search"
        :aria-label="$t('search.title')"
        :aria-keyshortcuts="shortcut.aria.value"
        @click="ui.openSearch()"
      >
        <Search :size="18" />
      </BaseButton>
    </AppTooltip>

    <!-- data-palette: the keymap lets Ctrl+K act in this dialog only (to swallow a repeat) -->
    <AppDialog
      v-if="ui.searchOpen"
      data-palette
      bare
      placement="top"
      :z-index="PICKER_LAYER"
      :hidden-title="$t('cmd.palette.open')"
      :initial-focus="() => palette?.input"
      @close="ui.closeSearch()"
    >
      <CommandPalette ref="palette" />
    </AppDialog>
  </div>
</template>

<style scoped>
.icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 38px;
  height: 38px;
  padding: 0;
  border: none;
  border-radius: 50%;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
  transition:
    background 0.12s ease,
    color 0.12s ease;
}
.icon-btn:hover {
  background: var(--surface-hover);
  color: var(--text);
}
</style>
