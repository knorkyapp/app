<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useClientsStore } from '@/stores/clients'
import { useProjectsStore } from '@/stores/projects'
import { useTasksStore } from '@/stores/tasks'
import { useEntriesStore } from '@/stores/entries'
import { isoToLocalInput, localInputToIso, localDateStartToIso, formatDate } from '@/utils/datetime'
import { useSettingsStore } from '@/stores/settings'
import { useFormat } from '@/composables/useFormat'
import { useBreadcrumbs } from '@/composables/useBreadcrumbs'
import { startOfWeek } from '@/utils/week'
import type { TimeEntry } from '@/domain/types'
import { tracksTime } from '@/domain/taskTypes'
import BaseButton from '@/components/ui/BaseButton.vue'

const { t } = useI18n()
const clients = useClientsStore()
const projects = useProjectsStore()
const tasks = useTasksStore()
// time goes onto timed tasks only, so a to-do is not offered
const timedTasks = computed(() => [...tasks.lookup.values()].filter((t) => tracksTime(t.taskType)))
const entries = useEntriesStore()
const settings = useSettingsStore()
const fmt = useFormat()

useBreadcrumbs(() => [{ label: t('nav.history') }])

// ---- date range (default: this week, from its first day -> today) ----
function pad(n: number) {
  return String(n).padStart(2, '0')
}
function toDateInput(d: Date) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}
function defaultFrom() {
  return toDateInput(startOfWeek(new Date(), fmt.weekStart.value))
}
function defaultTo() {
  const now = new Date()
  return toDateInput(new Date(now.getFullYear(), now.getMonth(), now.getDate()))
}

const fromDate = ref(defaultFrom())
const toDate = ref(defaultTo())
const clientId = ref('')
const projectId = ref('')

function range() {
  // inclusive of the 'to' day: add one day to the exclusive upper bound
  const to = new Date(`${toDate.value}T00:00`)
  to.setDate(to.getDate() + 1)
  return { from: localDateStartToIso(fromDate.value), to: to.toISOString() }
}

async function reload() {
  await entries.load(range())
}

watch([fromDate, toDate], reload)

// cascading project options
const projectOptions = computed(() =>
  clientId.value === ''
    ? [...projects.lookup.values()]
    : [...projects.lookup.values()].filter((p) => p.clientId === clientId.value),
)
watch(clientId, () => {
  const stillValid = projectOptions.value.some((p) => p.id === projectId.value)
  if (!stillValid) projectId.value = ''
})

interface Row {
  entry: TimeEntry
  taskTitle: string
  projectName: string
  projectId: string | null
  clientName: string
  clientId: string | null
  durationMs: number
}

function enrich(entry: TimeEntry): Row {
  const task = tasks.lookup.get(entry.taskId)
  const project = task ? projects.lookup.get(task.projectId) : undefined
  const client = project?.clientId ? clients.lookup.get(project.clientId) : undefined
  // credited, the time that counts: never the clock time of a shared entry
  const durationMs = entry.endTime ? entry.durationMs : 0
  return {
    entry,
    taskTitle: task?.title ?? t('common.unnamedTask'),
    projectName: project?.name ?? t('common.noProject'),
    projectId: project?.id ?? null,
    clientName: client?.name ?? '—',
    clientId: client?.id ?? null,
    durationMs,
  }
}

const rows = computed<Row[]>(() =>
  entries.items
    .filter((e) => e.endTime !== null)
    .map(enrich)
    .filter((r) => (clientId.value === '' ? true : r.clientId === clientId.value))
    .filter((r) => (projectId.value === '' ? true : r.projectId === projectId.value)),
)

const groupedByDay = computed(() => {
  const groups = new Map<string, { day: string; rows: Row[]; totalMs: number }>()
  for (const r of rows.value) {
    const day = isoToLocalInput(r.entry.startTime).slice(0, 10) // YYYY-MM-DD
    const g = groups.get(day) ?? { day, rows: [], totalMs: 0 }
    g.rows.push(r)
    g.totalMs += r.durationMs
    groups.set(day, g)
  }
  return [...groups.values()].sort((a, b) => b.day.localeCompare(a.day))
})

// ---- inline edit ----
const editingId = ref<string | null>(null)
const draft = ref({ start: '', end: '', note: '', taskId: '' })
// Captured when editing starts, so `saveEdit` can diff against the entry as it
// was loaded rather than the live store, which may already carry another
// device's change by the time the form is submitted.
const editingBaseline = ref<TimeEntry | null>(null)
// The two time fields exactly as `startEdit` filled them. `saveEdit` compares
// the live draft against this to tell "the user typed in the time field" from
// "the datetime-local round trip dropped the seconds", indistinguishable once
// the string has been back through `localInputToIso`, because
// `isoToLocalInput` is minute-precision and every timer-created entry has
// non-zero seconds.
const openedWith = ref({ start: '', end: '' })

function startEdit(r: Row) {
  editingId.value = r.entry.id
  editingBaseline.value = r.entry
  draft.value = {
    start: isoToLocalInput(r.entry.startTime),
    end: r.entry.endTime ? isoToLocalInput(r.entry.endTime) : '',
    note: r.entry.note,
    taskId: r.entry.taskId,
  }
  // from the draft itself, so the two can never drift apart
  openedWith.value = { start: draft.value.start, end: draft.value.end }
}
function cancelEdit() {
  editingId.value = null
  editingBaseline.value = null
  openedWith.value = { start: '', end: '' }
}
async function saveEdit(id: string) {
  const baseline = editingBaseline.value
  if (!baseline) return // nothing loaded to diff against
  try {
    await entries.update(
      id,
      {
        // An untouched time field submits the baseline's own value, not the
        // minute-truncated round trip of it. Otherwise every save, a note fix
        // included, rewrites both timestamps and recomputes `duration_ms`
        // over parallel tracking's divided credit, doubling the entry's
        // billed time.
        startTime:
          draft.value.start === openedWith.value.start
            ? baseline.startTime
            : localInputToIso(draft.value.start),
        endTime:
          draft.value.end === openedWith.value.end
            ? baseline.endTime
            : draft.value.end === ''
              ? null
              : localInputToIso(draft.value.end),
        note: draft.value.note,
        taskId: draft.value.taskId,
      },
      {
        startTime: baseline.startTime,
        endTime: baseline.endTime,
        note: baseline.note,
        taskId: baseline.taskId,
      },
      range(),
    )
    editingId.value = null
    editingBaseline.value = null
    openedWith.value = { start: '', end: '' }
  } catch {
    /* error surfaced via entries.error */
  }
}
async function del(id: string) {
  await entries.remove(id, range())
}

onMounted(async () => {
  await Promise.all([clients.loadAll(), projects.loadAll(), tasks.loadAll()])
  await reload()
})
</script>

<template>
  <section class="page stack">
    <h1>{{ $t('history.title') }}</h1>

    <div class="card row filters">
      <label>{{ $t('history.from') }} <input v-model="fromDate" type="date" /></label>
      <label>{{ $t('history.to') }} <input v-model="toDate" type="date" /></label>
      <label>
        {{ $t('history.client') }}
        <select v-model="clientId" data-test="filter-client">
          <option value="">{{ $t('common.all') }}</option>
          <option v-for="c in clients.lookup.values()" :key="c.id" :value="c.id">
            {{ c.name }}{{ c.archived ? $t('history.archivedSuffix') : '' }}
          </option>
        </select>
      </label>
      <label>
        {{ $t('history.project') }}
        <select v-model="projectId" data-test="filter-project">
          <option value="">{{ $t('common.all') }}</option>
          <option v-for="p in projectOptions" :key="p.id" :value="p.id">
            {{ p.name }}{{ p.archived ? $t('history.archivedSuffix') : '' }}
          </option>
        </select>
      </label>
    </div>

    <p v-if="entries.error" class="error">{{ entries.error }}</p>

    <div data-test="history-list" class="stack">
      <p v-if="rows.length === 0" class="muted">{{ $t('history.noEntries') }}</p>

      <div v-for="g in groupedByDay" :key="g.day" class="card stack">
        <div class="row">
          <h2>{{ formatDate(g.day + 'T00:00', settings.dateFormat, settings.locale) }}</h2>
          <span class="total">{{ fmt.duration(g.totalMs) }}</span>
        </div>

        <ul class="list">
          <li v-for="r in g.rows" :key="r.entry.id">
            <!-- view -->
            <div v-if="editingId !== r.entry.id" class="entry" data-test="history-entry">
              <div class="what">
                <span class="title">{{ r.taskTitle }}</span>
                <span class="muted">{{ r.projectName }} · {{ r.clientName }}</span>
                <span v-if="r.entry.note" class="muted">"{{ r.entry.note }}"</span>
              </div>
              <span class="dur">{{ fmt.duration(r.durationMs, { seconds: true }) }}</span>
              <div class="actions">
                <BaseButton variant="ghost" @click="startEdit(r)">{{
                  $t('common.edit')
                }}</BaseButton>
                <BaseButton variant="ghost" data-test="delete" @click="del(r.entry.id)">
                  {{ $t('common.delete') }}
                </BaseButton>
              </div>
            </div>
            <!-- edit -->
            <form v-else class="row edit" @submit.prevent="saveEdit(r.entry.id)">
              <input
                v-model="draft.start"
                type="datetime-local"
                :aria-label="$t('history.start')"
              />
              <input v-model="draft.end" type="datetime-local" :aria-label="$t('history.end')" />
              <select v-model="draft.taskId" :aria-label="$t('history.task')">
                <!-- `task`, not `t`: the script holds i18n's `t` -->
                <option v-for="task in timedTasks" :key="task.id" :value="task.id">
                  {{ task.title }}
                </option>
              </select>
              <input v-model="draft.note" :placeholder="$t('history.note')" />
              <BaseButton variant="primary" type="submit">{{ $t('common.save') }}</BaseButton>
              <BaseButton @click="cancelEdit">
                {{ $t('common.cancel') }}
              </BaseButton>
            </form>
          </li>
        </ul>
      </div>
    </div>
  </section>
</template>

<style scoped>
.filters {
  flex-wrap: wrap;
  gap: var(--space-4);
}
.filters label {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  font-size: 0.85rem;
  color: var(--text-muted);
}
.total {
  margin-left: auto;
  font-weight: 600;
}
.list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}
/* An entry: what was worked on, how long, and its actions — one line on a wide
   screen. */
.entry {
  display: flex;
  align-items: center;
  gap: var(--space-2);
}
.what {
  flex: 1 1 auto;
  min-width: 0;
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 0 var(--space-2);
}
.title {
  font-weight: 600;
}
.dur {
  flex: 0 0 auto;
  font-variant-numeric: tabular-nums;
}
.actions {
  flex: 0 0 auto;
  display: flex;
}
.edit {
  flex-wrap: wrap;
}

/* Phone (PHONE_MAX_WIDTH): on one line the five parts broke every word onto
   its own line and pushed Delete off the screen. Now a small card: the task
   and its duration on top, project · client below, the actions under that. */
@media (max-width: 640px) {
  .filters {
    display: grid;
    /* minmax(0, …): a bare 1fr never gets narrower than a date field's own
       width, and at 320 px two of those push the second column off screen */
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    gap: var(--space-3);
  }
  .filters label {
    min-width: 0;
  }
  .filters input,
  .filters select {
    width: 100%;
    min-width: 0;
  }
  .list {
    gap: 0;
  }
  .list > li + li {
    border-top: 1px solid var(--border);
  }
  .entry {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: start;
    gap: var(--space-1) var(--space-3);
    padding: var(--space-2) 0;
  }
  .what {
    flex-direction: column;
    align-items: stretch;
  }
  .actions {
    grid-column: 1 / -1;
    justify-content: flex-end;
    gap: var(--space-2);
  }
  .actions button {
    min-height: 44px;
  }
  .edit {
    padding: var(--space-2) 0;
  }
  .edit input,
  .edit select {
    flex: 1 1 100%;
    min-width: 0;
  }
}
</style>
