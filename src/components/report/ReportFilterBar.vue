<script setup lang="ts">
import { computed, onUnmounted, ref } from 'vue'
import { X } from '@lucide/vue'
import TaskPickerModal from '@/components/report/TaskPickerModal.vue'
import { useClientsStore } from '@/stores/clients'
import { useProjectsStore } from '@/stores/projects'
import { useTasksStore } from '@/stores/tasks'
import { useTagsStore } from '@/stores/tags'
import type { EntryQuery } from '@/domain/types'
import BaseButton from '@/components/ui/BaseButton.vue'

/** Every keystroke would otherwise write straight to the URL and trigger a
 *  round trip through the whole report pipeline; debouncing the *emit* (the
 *  input itself stays instantly responsive, since it isn't controlled by the
 *  round-tripped prop while typing) collapses a burst of keystrokes into one. */
const TEXT_DEBOUNCE_MS = 300

// Controlled, like ReportToolbar: `query` is owned by the page. Every change
// here is proposed as a whole new query via emit, built with spread so the
// prop itself is never touched.
const props = defineProps<{ query: EntryQuery }>()
const emit = defineEmits<{ 'update:query': [EntryQuery] }>()

const clients = useClientsStore()
const projects = useProjectsStore()
const tasks = useTasksStore()
const tags = useTagsStore()

function patch(next: Partial<EntryQuery>) {
  emit('update:query', { ...props.query, ...next })
}

// ---- client / project / task / tag: pick-to-add, chip-to-remove ----

// The page only ever calls `loadAll()` on these stores (never `load()`), which
// populates `lookup` but leaves `items`/`allItems` empty — so options here are
// read from `lookup`, exactly like the meta index the report itself builds on.
const clientOptions = computed(() =>
  [...clients.lookup.values()].filter((c) => !(props.query.clientIds ?? []).includes(c.id)),
)
const projectOptions = computed(() =>
  [...projects.lookup.values()].filter((p) => !(props.query.projectIds ?? []).includes(p.id)),
)
// The task filter is a search modal rather than a dropdown: a <select>'s width
// follows its longest option, and one long task title would stretch the whole
// filter bar (which also has to fit a 380px side panel).
const pickingTask = ref(false)
const tagOptions = computed(() =>
  [...tags.lookup.values()].filter((t) => !(props.query.tagIds ?? []).includes(t.id)),
)

function addClient(id: string) {
  if (!id) return
  patch({ clientIds: [...(props.query.clientIds ?? []), id] })
}
function removeClient(id: string) {
  patch({ clientIds: (props.query.clientIds ?? []).filter((x) => x !== id) })
}
function addProject(id: string) {
  if (!id) return
  patch({ projectIds: [...(props.query.projectIds ?? []), id] })
}
function removeProject(id: string) {
  patch({ projectIds: (props.query.projectIds ?? []).filter((x) => x !== id) })
}
function addTask(id: string) {
  if (!id) return
  patch({ taskIds: [...(props.query.taskIds ?? []), id] })
}
function removeTask(id: string) {
  patch({ taskIds: (props.query.taskIds ?? []).filter((x) => x !== id) })
}
function addTag(id: string) {
  if (!id) return
  patch({ tagIds: [...(props.query.tagIds ?? []), id] })
}
function removeTag(id: string) {
  patch({ tagIds: (props.query.tagIds ?? []).filter((x) => x !== id) })
}

const clientChips = computed(() =>
  (props.query.clientIds ?? []).map((id) => ({ id, label: clients.lookup.get(id)?.name ?? id })),
)
const projectChips = computed(() =>
  (props.query.projectIds ?? []).map((id) => ({ id, label: projects.lookup.get(id)?.name ?? id })),
)
const taskChips = computed(() =>
  (props.query.taskIds ?? []).map((id) => ({ id, label: tasks.lookup.get(id)?.title ?? id })),
)
const tagChips = computed(() =>
  (props.query.tagIds ?? []).map((id) => ({ id, label: tags.lookup.get(id)?.name ?? id })),
)
const anyChips = computed(
  () =>
    clientChips.value.length > 0 ||
    projectChips.value.length > 0 ||
    taskChips.value.length > 0 ||
    tagChips.value.length > 0,
)

// ---- billable: tri-state (true / false / both) ----

const billableValue = computed(() =>
  props.query.billable === true ? 'true' : props.query.billable === false ? 'false' : '',
)
function onBillableChange(e: Event) {
  const value = (e.target as HTMLSelectElement).value
  patch({ billable: value === 'true' ? true : value === 'false' ? false : undefined })
}

// ---- text + archived ----

let textTimer: ReturnType<typeof setTimeout> | null = null
function onTextInput(e: Event) {
  const value = (e.target as HTMLInputElement).value
  if (textTimer) clearTimeout(textTimer)
  textTimer = setTimeout(() => patch({ text: value }), TEXT_DEBOUNCE_MS)
}
onUnmounted(() => {
  if (textTimer) clearTimeout(textTimer)
})

function onArchivedChange(e: Event) {
  patch({ includeArchived: (e.target as HTMLInputElement).checked })
}

const hasActiveFilters = computed(
  () =>
    anyChips.value ||
    props.query.billable !== undefined ||
    !!props.query.text ||
    !!props.query.includeArchived,
)
function clearAll() {
  if (textTimer) clearTimeout(textTimer)
  emit('update:query', { from: props.query.from, to: props.query.to })
}
</script>

<template>
  <div class="filter-bar card">
    <div class="filter-row">
      <label class="field">
        <span class="field-label">{{ $t('report.filters.client') }}</span>
        <select
          data-test="filter-client"
          :value="''"
          @change="addClient(($event.target as HTMLSelectElement).value)"
        >
          <option value="">{{ $t('report.filters.client') }}</option>
          <option v-for="c in clientOptions" :key="c.id" :value="c.id">{{ c.name }}</option>
        </select>
      </label>

      <label class="field">
        <span class="field-label">{{ $t('report.filters.project') }}</span>
        <select
          data-test="filter-project"
          :value="''"
          @change="addProject(($event.target as HTMLSelectElement).value)"
        >
          <option value="">{{ $t('report.filters.project') }}</option>
          <option v-for="p in projectOptions" :key="p.id" :value="p.id">{{ p.name }}</option>
        </select>
      </label>

      <label class="field">
        <span class="field-label">{{ $t('report.filters.task') }}</span>
        <BaseButton
          variant="plain"
          class="picker-btn"
          data-test="filter-task"
          @click="pickingTask = true"
        >
          {{ $t('report.filters.selectTask') }}
        </BaseButton>
      </label>

      <label class="field">
        <span class="field-label">{{ $t('report.filters.tag') }}</span>
        <select
          data-test="filter-tag"
          :value="''"
          @change="addTag(($event.target as HTMLSelectElement).value)"
        >
          <option value="">{{ $t('report.filters.tag') }}</option>
          <option v-for="g in tagOptions" :key="g.id" :value="g.id">{{ g.name }}</option>
        </select>
      </label>

      <label class="field">
        <span class="field-label">{{ $t('report.filters.billable') }}</span>
        <select data-test="filter-billable" :value="billableValue" @change="onBillableChange">
          <option value="">{{ $t('common.all') }}</option>
          <option value="true">{{ $t('report.filters.billableOnly') }}</option>
          <option value="false">{{ $t('report.filters.nonBillableOnly') }}</option>
        </select>
      </label>

      <label class="field">
        <span class="field-label">{{ $t('report.filters.text') }}</span>
        <input
          type="text"
          data-test="filter-text"
          :value="query.text ?? ''"
          :placeholder="$t('report.filters.searchPlaceholder')"
          @input="onTextInput"
        />
      </label>

      <label class="field checkbox-field">
        <input
          type="checkbox"
          data-test="filter-archived"
          :checked="query.includeArchived ?? false"
          @change="onArchivedChange"
        />
        <span>{{ $t('report.filters.archived') }}</span>
      </label>

      <BaseButton
        v-if="hasActiveFilters"
        variant="ghost"
        class="clear-btn"
        data-test="filters-clear"
        @click="clearAll"
      >
        {{ $t('report.filters.clear') }}
      </BaseButton>
    </div>

    <div v-if="anyChips" class="chips">
      <span v-for="c in clientChips" :key="`client-${c.id}`" class="chip">
        {{ c.label }}
        <BaseButton
          variant="plain"
          class="chip-remove"
          :data-test="`chip-remove-client-${c.id}`"
          :aria-label="c.label"
          @click="removeClient(c.id)"
        >
          <X :size="12" />
        </BaseButton>
      </span>
      <span v-for="p in projectChips" :key="`project-${p.id}`" class="chip">
        {{ p.label }}
        <BaseButton
          variant="plain"
          class="chip-remove"
          :data-test="`chip-remove-project-${p.id}`"
          :aria-label="p.label"
          @click="removeProject(p.id)"
        >
          <X :size="12" />
        </BaseButton>
      </span>
      <span v-for="task in taskChips" :key="`task-${task.id}`" class="chip">
        {{ task.label }}
        <BaseButton
          variant="plain"
          class="chip-remove"
          :data-test="`chip-remove-task-${task.id}`"
          :aria-label="task.label"
          @click="removeTask(task.id)"
        >
          <X :size="12" />
        </BaseButton>
      </span>
      <span v-for="g in tagChips" :key="`tag-${g.id}`" class="chip">
        {{ g.label }}
        <BaseButton
          variant="plain"
          class="chip-remove"
          :data-test="`chip-remove-tag-${g.id}`"
          :aria-label="g.label"
          @click="removeTag(g.id)"
        >
          <X :size="12" />
        </BaseButton>
      </span>
    </div>

    <TaskPickerModal
      v-if="pickingTask"
      :selected-ids="props.query.taskIds ?? []"
      @select="addTask"
      @close="pickingTask = false"
    />
  </div>
</template>

<style scoped>
/* Sized like the selects beside it so the row still reads as one set of
   controls, despite this one opening a modal rather than a dropdown. */
.picker-btn {
  padding: var(--space-1) var(--space-2);
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--surface);
  color: var(--text);
  font: inherit;
  cursor: pointer;
  text-align: left;
}
.picker-btn:hover {
  background: var(--surface-hover);
}
.filter-bar {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}
.filter-row {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  gap: var(--space-3);
}
.field {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  font-size: 0.85rem;
  color: var(--text-muted);
}
.checkbox-field {
  flex-direction: row;
  align-items: center;
  gap: var(--space-1);
}
.clear-btn {
  margin-left: auto;
}
.chips {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}
.chip {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  padding: var(--space-1) var(--space-2);
  border: 1px solid var(--border);
  border-radius: 999px;
  background: var(--surface-hover);
  font-size: 0.78rem;
}
.chip-remove {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 16px;
  height: 16px;
  padding: 0;
  border: none;
  border-radius: 50%;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
}
.chip-remove:hover {
  filter: none;
  background: var(--surface);
  color: var(--text);
}

/* Phone (PHONE_MAX_WIDTH): two columns at full width, the search and the
   archived switch across both, instead of desktop-width fields that left
   half-empty rows and cut the search placeholder short. */
@media (max-width: 640px) {
  .filter-row {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    align-items: end;
  }
  .field select,
  .field input:not([type='checkbox']),
  .picker-btn {
    width: 100%;
    min-width: 0;
  }
  .picker-btn {
    min-height: 40px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .field:has(input[type='text']),
  .checkbox-field,
  .clear-btn {
    grid-column: 1 / -1;
  }
  .clear-btn {
    justify-self: end;
  }
}
</style>
