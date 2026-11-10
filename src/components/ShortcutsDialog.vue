<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { DialogTitle } from 'reka-ui'
import AppDialog from '@/components/ui/AppDialog.vue'
import { useCommandRegistry } from '@/composables/useKeymap'
import { isTauri } from '@/storage'
import { useKeymapStore } from '@/stores/keymap'
import { useUiStore } from '@/stores/ui'
import { formatBindingText } from '@/keymap/format'
import { isMacPlatform } from '@/keymap/stroke'

// Every keyboard shortcut in one list, opened by the `shortcuts.show` command.
// A command's live binding is the last one for it: a user binding comes after
// the default it overrides (as in the settings editor and the palette).
const ui = useUiStore()
const keymap = useKeymapStore()
const { commands } = useCommandRegistry()
const { t } = useI18n()
const isMac = isMacPlatform()
const desktop = isTauri()

const rows = computed(() =>
  [...commands.values()]
    .filter((c) => !(c.desktopOnly && !desktop) && c.enabled?.() !== false)
    .map((c) => {
      const keys = keymap.bindings.filter((b) => b.command === c.id).at(-1)?.keys ?? null
      return {
        id: c.id,
        label: t(c.labelKey),
        shortcut: keys ? formatBindingText(keys, isMac) : null,
      }
    }),
)
</script>

<template>
  <AppDialog
    v-if="ui.shortcutsOpen"
    max-width="520px"
    data-test="shortcuts-dialog"
    @close="ui.closeShortcuts()"
  >
    <DialogTitle as="h2">{{ $t('keymap.title') }}</DialogTitle>
    <table class="rows">
      <thead>
        <tr>
          <th>{{ $t('keymap.command') }}</th>
          <th>{{ $t('keymap.binding') }}</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="row in rows" :key="row.id" :data-test="`shortcut-row-${row.id}`">
          <td>{{ row.label }}</td>
          <td class="keys">
            <kbd v-if="row.shortcut">{{ row.shortcut }}</kbd>
            <span v-else class="muted">{{ $t('keymap.unbound') }}</span>
          </td>
        </tr>
      </tbody>
    </table>
    <RouterLink
      to="/settings/keymap"
      class="change"
      data-test="shortcuts-change"
      @click="ui.closeShortcuts()"
    >
      {{ $t('keymap.change') }}
    </RouterLink>
  </AppDialog>
</template>

<style scoped>
.rows {
  width: 100%;
  border-collapse: collapse;
}
.rows th {
  text-align: left;
  font-size: 0.7rem;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: var(--text-muted);
  padding-bottom: var(--space-2);
}
.rows td {
  padding: var(--space-1) 0;
  border-top: 1px solid var(--border);
}
.keys {
  text-align: right;
  white-space: nowrap;
  padding-left: var(--space-3);
}
kbd {
  font-family: inherit;
  font-size: 0.85rem;
  padding: 1px var(--space-2);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background: var(--surface-2, transparent);
}
.change {
  align-self: flex-start;
}
</style>
