<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import { Search } from '@lucide/vue'
import { ListboxContent, ListboxFilter, ListboxItem, ListboxRoot } from 'reka-ui'
import type { Task } from '@/domain/types'
import { useTasksStore } from '@/stores/tasks'
import { useProjectsStore } from '@/stores/projects'
import { useClientsStore } from '@/stores/clients'
import AppDialog from '@/components/ui/AppDialog.vue'
import { PICKER_LAYER } from '@/components/ui/layers'

/**
 * Pick one task by search, instead of a `<select>` of every task in the
 * database. Modelled on the global search palette (TaskSearch.vue) and
 * deliberately not a reuse of it: that one navigates to whatever you choose,
 * this one hands the id back to its caller.
 *
 * Not a dropdown: option width follows the longest task title, so one long
 * name would stretch the whole filter bar, and the report also renders in a
 * 380px side panel. A fixed-position modal is immune to how narrow its host is.
 *
 * The search field and its results are a Reka listbox with a filter: the
 * arrow keys move the highlight (stopping at the ends), Enter picks it, and a
 * screen reader hears which task is highlighted. Home and End stay the
 * field's, moving the cursor in what was typed. The pointer highlights what it
 * is over, and the highlight stays when it leaves the list, so Enter still
 * picks. The list is always open, so Escape is the dialog's and closes the
 * picker.
 */
const props = defineProps<{
  /** already-filtered tasks, hidden from the results so you cannot pick twice */
  selectedIds: string[]
  /** keeps only the tasks it accepts; every task is listed without it */
  filter?: (task: Task) => boolean
}>()
const emit = defineEmits<{ select: [string]; close: [] }>()

const tasks = useTasksStore()
const projects = useProjectsStore()
const clients = useClientsStore()

const query = ref('')
const input = ref<InstanceType<typeof ListboxFilter> | null>(null)
// what the listbox exposes that is used here (its own type is generic)
const root = ref<{ highlightItem: (value: string) => void } | null>(null)

// What was highlighted last. Reka drops the highlight when the pointer leaves
// the list; it comes back at once, so Enter never picks nothing.
let lastHighlighted: string | null = null

function noteHighlight(item: { value: unknown } | undefined): void {
  if (item && typeof item.value === 'string') lastHighlighted = item.value
}

async function keepHighlight(): Promise<void> {
  const value = lastHighlighted
  await nextTick()
  if (value && results.value.some((r) => r.id === value)) root.value?.highlightItem(value)
}

/** Home and End move the cursor in the field, not the highlight. */
function keepCaretKeys(event: KeyboardEvent): void {
  if (event.key === 'Home' || event.key === 'End') event.stopPropagation()
}

// Enough to fill the list without rendering thousands of rows; the search box
// is how you reach anything past it.
const MAX_RESULTS = 25

interface Hit {
  id: string
  title: string
  done: boolean
  context: string
}

const results = computed<Hit[]>(() => {
  const q = query.value.trim().toLowerCase()
  const taken = new Set(props.selectedIds)
  const hits: Hit[] = []
  for (const task of tasks.lookup.values()) {
    if (taken.has(task.id)) continue
    if (props.filter && !props.filter(task)) continue
    // an empty query lists what is there rather than an empty box: this is a
    // picker you browse, not a palette you summon with something in mind
    if (q && !task.title.toLowerCase().includes(q)) continue
    const project = projects.lookup.get(task.projectId)
    const client = project?.clientId ? clients.lookup.get(project.clientId) : undefined
    hits.push({
      id: task.id,
      title: task.title,
      done: task.done,
      context: [client?.name, project?.name].filter(Boolean).join(' · '),
    })
    if (hits.length >= MAX_RESULTS) break
  }
  return hits.sort((a, b) => Number(a.done) - Number(b.done)) // active first
})

// Split a title around the query so the matched run can be marked. Same
// approach as the search palette, so the two read alike.
function highlight(title: string): { text: string; hit: boolean }[] {
  const q = query.value.trim().toLowerCase()
  if (!q) return [{ text: title, hit: false }]
  const lc = title.toLowerCase()
  const out: { text: string; hit: boolean }[] = []
  let i = 0
  while (i < title.length) {
    const idx = lc.indexOf(q, i)
    if (idx === -1) {
      out.push({ text: title.slice(i), hit: false })
      break
    }
    if (idx > i) out.push({ text: title.slice(i, idx), hit: false })
    out.push({ text: title.slice(idx, idx + q.length), hit: true })
    i = idx + q.length
  }
  return out
}

function choose(id: unknown): void {
  if (typeof id !== 'string') return
  emit('select', id)
  emit('close')
}
</script>

<template>
  <AppDialog
    bare
    placement="top"
    :z-index="PICKER_LAYER"
    :hidden-title="$t('report.taskPicker.title')"
    overlay-test="task-picker"
    :initial-focus="() => input?.$el"
    @close="emit('close')"
  >
    <ListboxRoot
      ref="root"
      class="palette card"
      highlight-on-hover
      @update:model-value="choose"
      @highlight="noteHighlight"
      @leave="keepHighlight"
    >
      <!-- eslint-disable-next-line vuejs-accessibility/no-static-element-interactions -- not an action: keeps caret keys in the filter field from moving the list highlight -->
      <div class="field" @keydown.capture="keepCaretKeys">
        <Search :size="18" class="field-icon" />
        <ListboxFilter
          ref="input"
          v-model="query"
          data-test="task-picker-input"
          name="task-picker-search"
          autocomplete="off"
          :aria-label="$t('report.taskPicker.title')"
          :placeholder="$t('report.taskPicker.placeholder')"
        />
      </div>

      <ListboxContent
        v-if="results.length"
        as="ul"
        class="results"
        data-test="task-picker-results"
        :aria-label="$t('report.taskPicker.title')"
      >
        <ListboxItem
          v-for="r in results"
          :key="r.id"
          as="li"
          :value="r.id"
          class="result"
          data-test="task-picker-result"
        >
          <span class="r-title" :class="{ done: r.done }"
            ><template v-for="(seg, s) in highlight(r.title)" :key="s"
              ><mark v-if="seg.hit" class="hl">{{ seg.text }}</mark
              ><template v-else>{{ seg.text }}</template></template
            ></span
          >
          <span v-if="r.context" class="r-ctx">{{ r.context }}</span>
        </ListboxItem>
      </ListboxContent>
      <p v-else class="empty" data-test="task-picker-empty">
        {{
          query.trim()
            ? $t('report.taskPicker.noResults')
            : selectedIds.length
              ? $t('report.taskPicker.allPicked')
              : $t('report.taskPicker.noTasks')
        }}
      </p>
    </ListboxRoot>
  </AppDialog>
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
  border: none;
  background: transparent;
  font-size: 1.05rem;
  padding: var(--space-2) 0;
}
.field input:focus {
  outline: none;
}
.results {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
  max-height: 55vh;
  overflow-y: auto;
}
.result {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 1px;
  width: 100%;
  padding: var(--space-2) var(--space-3);
  border: none;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text);
  text-align: left;
  cursor: pointer;
}
.result[data-highlighted] {
  background: var(--surface-hover);
}
.r-title {
  font-weight: 500;
  color: var(--text);
}
.r-title.done {
  text-decoration: line-through;
  color: var(--text-muted);
}
.hl {
  background: color-mix(in srgb, var(--primary) 30%, transparent);
  color: var(--text);
  border-radius: 3px;
  padding: 0 1px;
  font-weight: 700;
}
.r-ctx {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  font-size: 0.78rem;
  color: var(--text-muted);
}
.empty {
  margin: 0;
  padding: var(--space-2) var(--space-3);
  color: var(--text-muted);
  font-size: 0.9rem;
}
</style>
