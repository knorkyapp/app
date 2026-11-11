<script setup lang="ts">
import { computed, nextTick, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { Search } from '@lucide/vue'
import { useTasksStore } from '@/stores/tasks'
import { useTaskLinksStore } from '@/stores/taskLinks'
import { useProjectsStore } from '@/stores/projects'
import { useClientsStore } from '@/stores/clients'
import { useKeymapStore } from '@/stores/keymap'
import { useFieldTextMatches } from '@/composables/useFieldTextMatches'
import { usePaletteActions } from '@/composables/usePaletteActions'
import { paletteOptionId, usePaletteCursor } from '@/composables/usePaletteCursor'
import { paletteItems, type PaletteItem } from '@/palette/items'
import { ariaKeyShortcut, formatBindingText } from '@/keymap/format'
import { isMacPlatform } from '@/keymap/stroke'
import { liveKeysFor } from '@/keymap/resolve'
import { createLogger } from '@/utils/log'
import PaletteRow from './PaletteRow.vue'

const log = createLogger('palette')
const { t } = useI18n()
const tasks = useTasksStore()
const taskLinks = useTaskLinksStore()
const projects = useProjectsStore()
const clients = useClientsStore()
const keymap = useKeymapStore()
const { primary, secondary, commands } = usePaletteActions()
const isMac = isMacPlatform()

// the palette's own commands would only reopen it
const OWN_COMMANDS = new Set(['palette.open', 'search.open'])

const query = ref('')
// tasks whose task fields hold the query, as the storage answers
const fieldMatches = useFieldTextMatches(query)
const input = ref<HTMLInputElement | null>(null)

/** The commands that can run here, each with its current in-app binding. */
const commandRows = computed(() =>
  [...commands.values()]
    .filter((c) => c.enabled?.() !== false && !OWN_COMMANDS.has(c.id))
    .map((c) => {
      const keys = liveKeysFor(keymap.bindings, c.id)
      return {
        id: c.id,
        label: t(c.labelKey),
        keys: keys ? formatBindingText(keys, isMac) : null,
        aria: keys ? ariaKeyShortcut(keys, isMac) : null,
      }
    }),
)
const ariaKeysById = computed(() => new Map(commandRows.value.map((c) => [c.id, c.aria])))

const items = computed<PaletteItem[]>(() =>
  paletteItems(query.value, {
    tasks: tasks.lookup.values(),
    projects: projects.lookup,
    clients: clients.lookup,
    linksFor: (id) => taskLinks.linksFor(id),
    linkFor: (id) => taskLinks.linkFor(id),
    fieldMatches: fieldMatches.value,
    lastWorked: tasks.lastWorked,
    commands: commandRows.value.map(({ id, label, keys }) => ({ id, label, keys })),
  }),
)

/** The items cut into runs of one kind, each keeping its place in the whole list. */
const groups = computed(() => {
  const out: { kind: PaletteItem['kind']; rows: { item: PaletteItem; index: number }[] }[] = []
  items.value.forEach((item, index) => {
    const last = out.at(-1)
    if (last?.kind === item.kind) last.rows.push({ item, index })
    else out.push({ kind: item.kind, rows: [{ item, index }] })
  })
  return out
})

const count = computed(() => items.value.length)
const { active, onKey } = usePaletteCursor(count, query)
const activeId = computed(() => (active.value < 0 ? undefined : paletteOptionId(active.value)))

function onKeydown(e: KeyboardEvent) {
  if (e.isComposing) return
  if (onKey(e)) {
    e.preventDefault()
    return
  }
  if (e.key !== 'Enter') return
  e.preventDefault()
  const item = items.value[active.value]
  if (item) void (e.altKey ? secondary(item) : primary(item))
}

onMounted(async () => {
  try {
    await Promise.all([
      tasks.loadAll(),
      tasks.loadTotals(), // the recent tasks shown before anything is typed
      projects.loadAll(),
      clients.loadAll(),
      taskLinks.loadAll(),
    ])
  } catch (err) {
    log.error('the palette could not load its lists', err)
  }
  await nextTick()
  input.value?.focus()
})

defineExpose({ input })
</script>

<template>
  <div class="palette card">
    <div class="field">
      <Search :size="18" class="field-icon" aria-hidden="true" />
      <input
        ref="input"
        v-model="query"
        name="palette-query"
        autocomplete="off"
        spellcheck="false"
        data-test="search-input"
        role="combobox"
        aria-autocomplete="list"
        aria-controls="palette-list"
        :aria-expanded="items.length > 0"
        :aria-activedescendant="activeId"
        :aria-label="t('palette.placeholder')"
        :placeholder="t('palette.placeholder')"
        @keydown="onKeydown"
      />
    </div>

    <div
      v-show="items.length"
      id="palette-list"
      role="listbox"
      class="results"
      :aria-label="t('cmd.palette.open')"
    >
      <ul
        v-for="g in groups"
        :key="`${g.kind}-${g.rows[0].index}`"
        role="group"
        class="group"
        :aria-label="t(`palette.groups.${g.kind}`)"
      >
        <li class="group-label" role="presentation" aria-hidden="true">
          {{ t(`palette.groups.${g.kind}`) }}
        </li>
        <PaletteRow
          v-for="r in g.rows"
          :key="`${r.item.kind}-${r.item.id}`"
          :item="r.item"
          :option-id="paletteOptionId(r.index)"
          :active="r.index === active"
          :query="query"
          :shortcut-keys="r.item.kind === 'command' ? ariaKeysById.get(r.item.id) : null"
          @choose="primary(r.item)"
        />
      </ul>
    </div>
    <p v-if="!items.length && query.trim()" class="empty" data-test="search-empty">
      {{ t('palette.noResults') }}
    </p>
    <p class="hint">{{ t('palette.hint') }}</p>
  </div>
</template>

<style scoped>
.palette {
  width: min(560px, calc(100% - var(--space-8)));
  padding: var(--space-2);
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}
.field {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-1) var(--space-2);
  border-bottom: 1px solid var(--border);
}
.field-icon {
  color: var(--text-muted);
  flex: none;
}
.field input {
  flex: 1 1 auto;
  width: 100%;
  min-width: 0;
  border: none;
  background: transparent;
  font-size: 1.05rem;
  padding: var(--space-2) 0;
}
.field:focus-within {
  /* the input has no box of its own, so the field wears the ring (inside, so
     the dialog's edge does not clip it) */
  outline: 2px solid var(--focus-ring);
  outline-offset: -2px;
}
.field input:focus {
  outline: none;
}
.results {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  max-height: 55vh;
  overflow-y: auto;
}
.group {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.group-label {
  padding: 0 var(--space-3);
  font-size: 0.72rem;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  color: var(--text-muted);
}
.empty,
.hint {
  margin: 0;
  padding: var(--space-2) var(--space-3);
  color: var(--text-muted);
  font-size: 0.9rem;
}
.hint {
  border-top: 1px solid var(--border);
  font-size: 0.75rem;
}
/* a phone has no keyboard to press these keys on */
@media (pointer: coarse) {
  .hint {
    display: none;
  }
}
</style>
