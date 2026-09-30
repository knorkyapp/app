<script setup lang="ts">
import { computed } from 'vue'
import { useSettingsStore } from '@/stores/settings'
import { formatDate } from '@/utils/datetime'
import { useFormat } from '@/composables/useFormat'
import type { TimeEntry } from '@/domain/types'
import type { MetaIndex } from '@/utils/report/meta'

const props = defineProps<{ entries: TimeEntry[]; index: MetaIndex }>()

const settings = useSettingsStore()
const fmt = useFormat()

// newest first — ISO-8601 strings sort lexicographically the same as chronologically.
// The meta lookup is resolved here rather than per cell: client and project
// share one cell, so the row needs it twice.
const rows = computed(() =>
  [...props.entries]
    .sort((a, b) => b.startTime.localeCompare(a.startTime))
    .map((entry) => ({ entry, meta: props.index.of(entry.taskId) })),
)
</script>

<template>
  <table v-if="rows.length" class="card entry-table">
    <thead>
      <tr>
        <th>{{ $t('report.date') }}</th>
        <!-- Client and project share a column on screen: the project only ever
             means something under its client, and the pair costs less width
             stacked than side by side. The CSV keeps them apart — a spreadsheet
             wants one value per cell (see toDetailedCsv). -->
        <th>{{ $t('report.clientProject') }}</th>
        <th>{{ $t('report.task') }}</th>
        <th>{{ $t('report.note') }}</th>
        <th class="num">{{ $t('report.hours') }}</th>
      </tr>
    </thead>
    <tbody>
      <!-- Read-only on purpose: the only editor, EditTimeModal, edits a task's
           *today* total, not a specific past entry, so wiring it to a row click
           here would silently retarget whatever the user believes they're
           changing. -->
      <tr v-for="{ entry, meta } in rows" :key="entry.id" data-test="entry-row">
        <td>{{ formatDate(entry.startTime, settings.dateFormat) }}</td>
        <td>
          <div class="who" data-test="entry-client-project">
            <span>{{ meta?.client?.name ?? '—' }}</span>
            <span v-if="meta?.project" class="proj muted">{{ meta.project.name }}</span>
          </div>
        </td>
        <td>{{ meta?.task.title ?? '—' }}</td>
        <td class="note">{{ entry.note }}</td>
        <td class="num">{{ fmt.duration(entry.durationMs) }}</td>
      </tr>
    </tbody>
  </table>
  <p v-else class="card muted" data-test="entries-empty">{{ $t('report.overviewEmpty') }}</p>
</template>

<style scoped>
.entry-table {
  width: 100%;
  border-collapse: collapse;
}
.entry-table th,
.entry-table td {
  text-align: left;
  padding: var(--space-2) var(--space-1);
  border-bottom: 1px solid var(--border);
}
.entry-table thead th {
  font-size: 0.8rem;
  color: var(--text-muted);
  font-weight: 600;
}
.entry-table th.num,
.entry-table td.num {
  text-align: right;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
/* client above, project beneath — one cell, two lines */
.who {
  display: flex;
  flex-direction: column;
  min-width: 0;
}
.proj {
  font-size: 0.8rem;
}
.note {
  color: var(--text-muted);
  max-width: 220px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
