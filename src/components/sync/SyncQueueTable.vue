<script setup lang="ts">
import type { QueueDetails } from '@/sync/diagnostics'

// The upload queue in the expert view: what waits, oldest first, each with
// what it would send.
defineProps<{ queue: QueueDetails }>()
const OPS = ['PUT', 'PATCH', 'DELETE']
</script>

<template>
  <details class="block" open data-test="sync-queue">
    <summary>
      {{ $t('syncPanel.sections.queue') }}
      <span class="count">{{
        $t('syncPanel.queue.total', { count: queue.total }, queue.total)
      }}</span>
    </summary>
    <div v-if="queue.entries.length" class="scroll">
      <table>
        <thead>
          <tr>
            <th>{{ $t('syncPanel.queue.id') }}</th>
            <th>{{ $t('syncPanel.queue.tx') }}</th>
            <th>{{ $t('syncPanel.queue.op') }}</th>
            <th>{{ $t('syncPanel.queue.table') }}</th>
            <th>{{ $t('syncPanel.queue.row') }}</th>
          </tr>
        </thead>
        <tbody>
          <template v-for="e in queue.entries" :key="e.id">
            <tr data-test="sync-queue-row">
              <td class="num">{{ e.id }}</td>
              <td class="num">{{ e.txId ?? '—' }}</td>
              <td>
                <span class="op" :class="e.op.toLowerCase()">
                  {{ OPS.includes(e.op) ? $t(`syncPanel.queue.ops.${e.op}`) : e.op }}
                </span>
              </td>
              <td class="mono">{{ e.table }}</td>
              <td class="mono row-id" :title="e.rowId">{{ e.rowId }}</td>
            </tr>
            <tr v-if="e.data" class="data">
              <td colspan="5">
                <details>
                  <summary>{{ $t('syncPanel.queue.contents') }}</summary>
                  <pre>{{ JSON.stringify(e.data, null, 2) }}</pre>
                </details>
              </td>
            </tr>
          </template>
        </tbody>
      </table>
    </div>
    <p v-if="queue.total > queue.entries.length" class="note">
      {{ $t('syncPanel.queue.showing', { shown: queue.entries.length }) }}
    </p>
  </details>
</template>

<style scoped>
.block {
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background: var(--surface);
}
.block > summary {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  align-items: baseline;
  padding: var(--space-2) var(--space-3);
  font-weight: 600;
  font-size: 0.9rem;
  cursor: pointer;
}
.count {
  color: var(--text-muted);
  font-weight: 500;
  font-size: 0.8rem;
}
.scroll {
  overflow-x: auto;
  padding: 0 var(--space-3) var(--space-2);
}
table {
  width: 100%;
  border-collapse: collapse;
  font-size: 0.8rem;
}
th {
  text-align: left;
  color: var(--text-muted);
  font-weight: 600;
  padding: 4px 6px;
  border-bottom: 1px solid var(--border);
  white-space: nowrap;
}
td {
  padding: 4px 6px;
  border-top: 1px solid var(--border);
  vertical-align: top;
}
.data td {
  border-top: none;
  padding-top: 0;
}
.num {
  font-variant-numeric: tabular-nums;
  color: var(--text-muted);
}
.mono,
pre {
  font-family: var(--font-mono, ui-monospace, SFMono-Regular, Menlo, Consolas, monospace);
}
.row-id {
  max-width: 10rem;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.op {
  display: inline-block;
  padding: 0 6px;
  border-radius: 999px;
  font-size: 0.72rem;
  font-weight: 700;
  background: var(--surface-hover);
}
.op.put {
  color: var(--success);
}
.op.delete {
  color: var(--danger);
}
.op.patch {
  color: var(--primary);
}
pre {
  margin: 4px 0 0;
  padding: var(--space-2);
  border-radius: var(--radius-sm);
  background: var(--bg);
  font-size: 0.75rem;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.data summary {
  color: var(--text-muted);
  cursor: pointer;
}
.note {
  margin: 0;
  padding: 0 var(--space-3) var(--space-2);
  color: var(--text-muted);
  font-size: 0.8rem;
}
</style>
