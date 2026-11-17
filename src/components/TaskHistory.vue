<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { CalendarDays, List, Plus, Trash2 } from '@lucide/vue'
import type { TimeEntry } from '@/domain/types'
import { formatDate } from '@/utils/datetime'
import { localDateKey } from '@/utils/contributions'
import { getRepository } from '@/storage'
import { useSettingsStore } from '@/stores/settings'
import { useToastsStore } from '@/stores/toasts'
import { planTrackedTimeEdit } from '@/utils/trackedTimeEdit'
import { applyTrackedTimeEdits } from '@/utils/applyTrackedTimeEdits'
import { useDeviceStore } from '@/stores/device'
import { useTimerStore } from '@/stores/timer'
import { useFormat } from '@/composables/useFormat'
import EditableDuration from '@/components/EditableDuration.vue'
import ConfirmDialog from '@/components/ConfirmDialog.vue'
import AddTimeForm from '@/components/task/AddTimeForm.vue'
import { clockNow } from '@/utils/clock'
import { usePlanStore } from '@/stores/plan'
import BaseButton from '@/components/ui/BaseButton.vue'

// Newest-first list of a task's time entries (parent owns loading).
const props = defineProps<{ taskId: string; entries: TimeEntry[] }>()
// A row was retimed, added or deleted; the parent reloads what it owns.
const emit = defineEmits<{ changed: [] }>()
const plan = usePlanStore()

const { t } = useI18n()
const settings = useSettingsStore()
const toasts = useToastsStore()
const fmt = useFormat()
const grouped = ref(true) // group by day by default; toggle for the full flat list

const timer = useTimerStore()

// What the task is credited, the same as its "Time tracked": an entry that
// ran beside other timers holds only its share of its clock time. A running
// one, what it holds so far.
function entryMs(e: TimeEntry): number {
  if (e.endTime !== null) return e.durationMs
  return timer.liveCreditedFor(e.id, clockNow()) || e.durationMs
}
function clockMs(e: TimeEntry): number {
  return e.endTime ? Date.parse(e.endTime) - Date.parse(e.startTime) : 0
}
// shared with other timers: a minute or more short of its clock time
const isShared = (e: TimeEntry) => clockMs(e) - e.durationMs >= 60_000

const totalMs = computed(() => props.entries.reduce((sum, e) => sum + entryMs(e), 0))

// hour:minute only — the exact seconds live in the duration, not in the range
function timeOfDay(iso: string): string {
  return fmt.time(iso)
}

// short weekday in the app locale, as the dashboard day rows show it
const weekdayFormat = computed(() => new Intl.DateTimeFormat(settings.locale, { weekday: 'short' }))
function weekdayOf(iso: string): string {
  return weekdayFormat.value.format(new Date(iso))
}

// Grouped: one row per day with that day's accumulated time. Flat: every entry.
// entries are newest-first, so day order stays newest-first too.
type DayRow = {
  type: 'day'
  key: string
  label: string
  weekday: string
  totalMs: number
  running: boolean
  entries: TimeEntry[]
}
type EntryRow = { type: 'entry'; entry: TimeEntry }
const rows = computed<(DayRow | EntryRow)[]>(() => {
  if (!grouped.value) return props.entries.map((entry) => ({ type: 'entry', entry }))
  const days = new Map<string, DayRow>()
  const order: string[] = []
  for (const e of props.entries) {
    const key = localDateKey(new Date(e.startTime))
    let day = days.get(key)
    if (!day) {
      day = {
        type: 'day',
        key,
        label: formatDate(e.startTime, settings.dateFormat, settings.locale),
        weekday: weekdayOf(e.startTime),
        totalMs: 0,
        running: false,
        entries: [],
      }
      days.set(key, day)
      order.push(key)
    }
    day.totalMs += entryMs(e)
    day.entries.push(e)
    if (e.endTime === null) day.running = true
  }
  return order.map((k) => days.get(k)!)
})

// ---- retiming a row ----
//
// Writing happens here rather than in each host, so the drawer, the task page
// and the edit-time dialog all change tracked time the same way; they only
// reload afterwards, on `changed`.

// ---- adding and deleting ----

const adding = ref(false)
function onAdded() {
  adding.value = false
  emit('changed')
}

// A row to delete, waiting for the user to confirm: a day row takes all of
// that day's entries with it, as retiming it does.
const deleting = ref<DayRow | EntryRow | null>(null)
const deleteMessage = computed(() => {
  const row = deleting.value
  if (!row) return ''
  if (row.type === 'day') {
    return t('taskInfo.deleteDayDesc', { duration: fmt.duration(row.totalMs), date: row.label })
  }
  const e = row.entry
  return t('taskInfo.deleteEntryDesc', {
    duration: fmt.duration(entryMs(e)),
    date: formatDate(e.startTime, settings.dateFormat, settings.locale),
    range: `${timeOfDay(e.startTime)}–${timeOfDay(e.endTime ?? e.startTime)}`,
  })
})

async function confirmDelete(): Promise<void> {
  const row = deleting.value
  deleting.value = null
  if (!row) return
  const entries = row.type === 'day' ? row.entries : [row.entry]
  try {
    const repo = await getRepository()
    for (const e of entries) await repo.deleteEntry(e.id)
  } catch (e) {
    toasts.show({ message: t('taskInfo.deleteFailed', { message: (e as Error).message }) })
  }
  emit('changed') // also after a failure part-way: some rows may be gone
}

async function retime(row: DayRow | EntryRow, targetMs: number): Promise<void> {
  const entries = row.type === 'day' ? row.entries : [row.entry]
  const edits = planTrackedTimeEdit(entries, targetMs)
  if (edits.length === 0) return
  if (!plan.allows(() => plan.guardTask(props.taskId))) return
  try {
    // only finished entries are retimed, and any device may correct those
    const deviceId = await useDeviceStore().requireId()
    await applyTrackedTimeEdits(await getRepository(), edits, entries, deviceId)
    emit('changed')
  } catch (e) {
    toasts.show({ message: t('taskInfo.timeEditFailed', { message: (e as Error).message }) })
  }
}
</script>

<template>
  <section class="history">
    <div class="history-head">
      <span class="lbl">{{ $t('taskInfo.history') }}</span>
      <div class="history-meta">
        <span v-if="entries.length" class="history-total" data-test="history-total">
          {{ fmt.duration(totalMs, { seconds: true }) }}
        </span>
        <BaseButton
          variant="plain"
          class="icon"
          data-test="history-add"
          :title="$t('taskInfo.addTime')"
          :aria-label="$t('taskInfo.addTime')"
          :aria-expanded="adding"
          @click="adding = !adding"
        >
          <Plus :size="16" />
        </BaseButton>
        <BaseButton
          v-if="entries.length"
          variant="plain"
          class="icon group-toggle"
          data-test="history-toggle"
          :title="grouped ? $t('taskInfo.showAllEntries') : $t('taskInfo.groupByDay')"
          @click="grouped = !grouped"
        >
          <component :is="grouped ? List : CalendarDays" :size="16" />
        </BaseButton>
      </div>
    </div>

    <AddTimeForm v-if="adding" :task-id="taskId" @added="onAdded" @cancel="adding = false" />

    <p v-if="entries.length === 0" class="muted empty" data-test="history-empty">
      {{ $t('taskInfo.noHistory') }}
    </p>

    <ul v-else class="entries" data-test="history-list">
      <template v-for="row in rows" :key="row.type === 'day' ? `d-${row.key}` : row.entry.id">
        <li v-if="row.type === 'day'" class="entry" data-test="history-day">
          <span class="entry-date">
            <span class="entry-weekday" data-test="history-weekday">{{ row.weekday }}</span>
            {{ row.label }}
          </span>
          <span class="entry-right">
            <span v-if="row.running" class="entry-running">{{ $t('taskInfo.running') }}</span>
            <span v-if="row.running" class="entry-dur strong">
              {{ fmt.duration(row.totalMs, { seconds: true }) }}
            </span>
            <EditableDuration
              v-else
              :ms="row.totalMs"
              strong
              :title="$t('taskInfo.editDuration')"
              @save="retime(row, $event)"
            />
            <BaseButton
              v-if="!row.running"
              variant="plain"
              class="icon delete"
              data-test="history-delete"
              :title="$t('taskInfo.deleteDay')"
              :aria-label="$t('taskInfo.deleteDay')"
              @click="deleting = row"
            >
              <Trash2 :size="14" />
            </BaseButton>
          </span>
        </li>
        <li v-else class="entry" data-test="history-entry">
          <div class="entry-main">
            <span class="entry-date">
              <span class="entry-weekday" data-test="history-weekday">
                {{ weekdayOf(row.entry.startTime) }}
              </span>
              {{ formatDate(row.entry.startTime, settings.dateFormat, settings.locale) }}
            </span>
            <span class="entry-range">
              {{ timeOfDay(row.entry.startTime) }}–{{
                row.entry.endTime ? timeOfDay(row.entry.endTime) : '…'
              }}
              <span
                v-if="isShared(row.entry)"
                class="shared"
                data-test="history-shared"
                :title="$t('taskInfo.sharedHint')"
              >
                · {{ $t('taskInfo.shared') }}
              </span>
            </span>
          </div>
          <span v-if="row.entry.endTime === null" class="entry-running">
            {{ $t('taskInfo.running') }}
          </span>
          <span v-else class="entry-right">
            <EditableDuration
              :ms="entryMs(row.entry)"
              :title="$t('taskInfo.editDuration')"
              @save="retime(row, $event)"
            />
            <BaseButton
              variant="plain"
              class="icon delete"
              data-test="history-delete"
              :title="$t('taskInfo.deleteEntry')"
              :aria-label="$t('taskInfo.deleteEntry')"
              @click="deleting = row"
            >
              <Trash2 :size="14" />
            </BaseButton>
          </span>
        </li>
      </template>
    </ul>

    <ConfirmDialog
      v-if="deleting"
      :title="
        deleting.type === 'day' ? $t('taskInfo.deleteDayTitle') : $t('taskInfo.deleteEntryTitle')
      "
      :message="deleteMessage"
      :confirm-label="$t('common.delete')"
      @confirm="confirmDelete"
      @cancel="deleting = null"
    />
  </section>
</template>

<style scoped>
.history {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  min-height: 0;
}
.lbl {
  font-size: 0.85rem;
  color: var(--text-muted);
}
.history-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
}
.history-meta {
  display: flex;
  align-items: center;
  gap: var(--space-2);
}
.history-total {
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  color: var(--primary);
}
.icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  padding: 0;
  border-radius: 50%;
  border: 1px solid transparent;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
  transition:
    background 0.12s ease,
    color 0.12s ease;
}
.icon:hover {
  background: var(--surface-hover);
  color: var(--text);
}
.icon.delete {
  width: 26px;
  height: 26px;
}
.icon.delete:hover {
  color: var(--danger);
}
.empty {
  margin: 0;
  font-size: 0.9rem;
}
/* one recessed well with hairline separators — per-row cards on var(--surface)
   are invisible against the card they sit in, so the list sits back instead */
.entries {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  background: var(--bg);
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  overflow: hidden;
}
.entry {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
  padding: var(--space-2) var(--space-3);
  border-bottom: 1px solid var(--border);
}
.entry:last-child {
  border-bottom: none;
}
.entry-main {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
}
.entry-right {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  flex: none;
}
.entry-date {
  font-weight: 500;
  font-variant-numeric: tabular-nums;
}
/* weekday reads as a label in front of the date, not as part of it */
.entry-weekday {
  display: inline-block;
  min-width: 3ch; /* keeps the dates aligned across rows */
  margin-right: var(--space-1);
  color: var(--text-muted);
  font-weight: 400;
}
.entry-range {
  font-size: 0.78rem;
  color: var(--text-muted);
  font-variant-numeric: tabular-nums;
}
.entry-dur {
  flex: none;
  font-variant-numeric: tabular-nums;
  color: var(--text-muted);
}
.entry-dur.strong {
  font-weight: 700;
  color: var(--text);
}
.entry-running {
  flex: none;
  font-size: 0.72rem;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  color: var(--primary);
}
</style>
