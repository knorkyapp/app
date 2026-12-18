<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { ChevronRight } from '@lucide/vue'
import { useAccountStore } from '@/stores/account'
import { useDeviceStore } from '@/stores/device'
import { changeAuthorKey } from '@/sync/assistant'
import { useSettingsStore } from '@/stores/settings'
import { useSyncStore, type ChangeRecord } from '@/stores/sync'
import { formatDate } from '@/utils/datetime'
import { useFormat } from '@/composables/useFormat'
import { useIssueStateLabel } from '@/composables/useIssueStateLabel'
import { linkStatusRecords } from '@/utils/linkStatusHistory'
import { fieldValueRecords, type HistoryLine, type LinedRecord } from '@/utils/fieldValueHistory'
import type { IssueSource } from '@/storage/Repository'
import BaseButton from '@/components/ui/BaseButton.vue'

// A row's change history as the server saw it, read on demand. `ignored`
// entries are left out: the server dropped them without effect (a stale or
// repeated write), so listing them would show changes that never happened.
// `currency` prices `hourly_rate_cents`; the app default when the host does not know it.
// `links` are the task's issue links: their status changes join the task's own.
// `fieldValues` are its task field values, each named and put in words by the host.
const props = withDefaults(
  defineProps<{
    table: string
    rowId: string
    currency?: string
    links?: { rowId: string; source: IssueSource }[]
    fieldValues?: { rowId: string; name: string; show: (value: string | null) => string }[]
  }>(),
  { currency: 'EUR', links: () => [], fieldValues: () => [] },
)

const { t, te } = useI18n()
const account = useAccountStore()
const device = useDeviceStore()
const settings = useSettingsStore()
const sync = useSyncStore()
const fmt = useFormat()
const stateLabel = useIssueStateLabel()

const visible = computed(
  () => account.signedIn && sync.status !== null && sync.status.state !== 'off',
)

const open = ref(false)
const loading = ref(false)
const offline = ref(false)
const records = ref<(ChangeRecord | LinedRecord)[]>([])

// Only the newest request may write: a slow answer for an earlier row (or an
// earlier revision) must never overwrite the one the reader is looking at.
let requestId = 0

async function load() {
  const mine = ++requestId
  loading.value = true
  try {
    const { links, fieldValues } = props
    const [own, ...extra] = await Promise.all([
      sync.history(props.table, props.rowId),
      // the issues' states and the field values are extra: without them the
      // row's own history is still worth showing
      ...links.map((l) => sync.history('task_links', l.rowId).catch(() => [])),
      ...fieldValues.map((f) => sync.history('task_field_values', f.rowId).catch(() => [])),
    ])
    if (mine !== requestId) return
    const statuses = links.flatMap((l, i) => linkStatusRecords(extra[i], l.source, stateLabel))
    const values = fieldValues.flatMap((f, i) =>
      fieldValueRecords(extra[links.length + i], f.name, f.show),
    )
    // newest first, as each list comes: the server's sequence orders them all
    records.value = [...own, ...statuses, ...values].sort((a, b) => b.seq - a.seq)
    offline.value = false
  } catch {
    if (mine !== requestId) return
    // Being unreachable is the ordinary case for a desktop app, not a fault.
    offline.value = true
  } finally {
    if (mine === requestId) loading.value = false
  }
}

function toggle() {
  open.value = !open.value
  if (open.value) {
    records.value = []
    void load()
  }
}

// Another row, or another device's change arriving: refetch while open.
watch(
  () => [
    props.table,
    props.rowId,
    props.links.map((l) => l.rowId).join(','),
    props.fieldValues.map((f) => f.rowId).join(','),
  ],
  () => {
    records.value = []
    offline.value = false
    if (open.value) void load()
    else requestId++ // drop any answer still in flight for the old row
  },
)
watch(
  () => sync.revision,
  () => {
    if (open.value) void load()
  },
)

type Line = HistoryLine
interface Row {
  seq: number
  when: string
  who: string
  text: string | null
  lines: Line[]
}

function asObject(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

function fieldLabel(column: string): string {
  const key = `changeHistory.fields.${column}`
  return te(key) ? t(key) : column
}

function showValue(column: string, value: unknown): string {
  if (value === null || value === undefined || value === '') return t('changeHistory.empty')
  if (column === 'billable' || column === 'done')
    return t(value ? 'changeHistory.yes' : 'changeHistory.no')
  if (
    (column === 'task_type' || column === 'default_task_type') &&
    (value === 'timed' || value === 'todo')
  )
    return t(`taskType.${value}`)
  if (typeof value === 'number') {
    if (column === 'hourly_rate_cents') return fmt.money(value, props.currency)
    if (column === 'estimate_minutes') return fmt.duration(value * 60_000)
    if (column === 'duration_ms') return fmt.duration(value)
  }
  if (column === 'due_date' && typeof value === 'string')
    return formatDate(`${value}T00:00`, settings.dateFormat, settings.locale)
  if (column.endsWith('_at') && typeof value === 'string')
    return `${formatDate(value, settings.dateFormat, settings.locale)} ${fmt.time(value)}`
  const s = typeof value === 'string' ? value : JSON.stringify(value)
  return s.length > 80 ? `${s.slice(0, 80)}…` : s
}

function linesOf(r: ChangeRecord | LinedRecord): Line[] {
  // a field value's line comes in words already, under the field's own name
  if ('line' in r) return [r.line]
  const changed = asObject(r.changed)
  const previous = asObject(r.previous)
  const created = r.previous === null
  return (
    Object.keys(changed)
      // `note_id` is a link to a note, not a value anyone reads
      .filter((column) => column !== 'updated_at' && column !== 'id' && column !== 'note_id')
      .map((column) => ({
        field: fieldLabel(column),
        from: created ? null : showValue(column, previous[column]),
        to: showValue(column, changed[column]),
      }))
  )
}

function textOf(r: ChangeRecord): string | null {
  if (r.status === 'cascade') return t('changeHistory.cascade')
  if (r.status === 'rejected') return t('changeHistory.rejected')
  if (r.operation === 'DELETE') return t('changeHistory.deleted')
  return null
}

const rows = computed<Row[]>(() =>
  records.value
    .filter((r) => r.status !== 'ignored')
    .map((r) => {
      const at = r.clientTime ?? r.appliedAt
      return {
        seq: r.seq,
        when: `${formatDate(at, settings.dateFormat, settings.locale)} ${fmt.time(at)}`,
        who: t(changeAuthorKey(r.deviceId, device.id)),
        text: textOf(r),
        // A cascade explains itself in words; its {deleted_at: null} is noise.
        lines: r.status === 'cascade' ? [] : linesOf(r),
      }
    }),
)
</script>

<template>
  <div v-if="visible" class="change-history" data-test="change-history">
    <BaseButton
      variant="plain"
      class="toggle"
      :class="{ open }"
      :aria-expanded="open"
      data-test="change-history-toggle"
      @click="toggle"
    >
      <ChevronRight class="chevron" :size="16" />
      <span>{{ $t('changeHistory.title') }}</span>
    </BaseButton>
    <template v-if="open">
      <p v-if="offline" class="note" data-test="change-history-offline">
        {{ $t('changeHistory.needsConnection') }}
      </p>
      <p v-else-if="loading && !records.length" class="note">{{ $t('changeHistory.loading') }}</p>
      <p v-else-if="!rows.length" class="note" data-test="change-history-empty">
        {{ $t('changeHistory.none') }}
      </p>
      <ul v-else class="list">
        <li v-for="row in rows" :key="row.seq" class="item" data-test="change-row">
          <div class="head">
            <span>{{ row.when }}</span>
            <span class="who">{{ row.who }}</span>
          </div>
          <div v-if="row.text" class="text" data-test="change-text">{{ row.text }}</div>
          <div v-for="line in row.lines" :key="line.field" class="line" data-test="change-line">
            <span class="field">{{ line.field }}</span>
            <template v-if="line.from !== null">
              <span class="from">{{ line.from }}</span>
              <span aria-hidden="true">→</span>
            </template>
            <span class="to">{{ line.to }}</span>
          </div>
        </li>
      </ul>
    </template>
  </div>
</template>

<style scoped>
.change-history {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}
.toggle {
  align-self: flex-start;
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  padding: var(--space-1) 0;
  border: 0;
  background: transparent;
  color: var(--text-muted);
  font: inherit;
  font-size: 0.85rem;
  cursor: pointer;
}
.chevron {
  flex: none;
  transition: transform 0.12s ease;
}
.toggle.open .chevron {
  transform: rotate(90deg);
}
.note {
  margin: 0;
  font-size: 0.85rem;
  color: var(--text-muted);
}
.list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}
.head {
  display: flex;
  gap: var(--space-2);
  font-size: 0.78rem;
  color: var(--text-muted);
}
.text,
.line {
  font-size: 0.85rem;
}
.line {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1) var(--space-2);
}
.field {
  color: var(--text-muted);
}
.from {
  text-decoration: line-through;
  color: var(--text-muted);
}
</style>
