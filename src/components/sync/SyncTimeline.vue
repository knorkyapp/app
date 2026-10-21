<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import {
  AlertTriangle,
  ArrowDownToLine,
  ArrowUpFromLine,
  CircleCheck,
  CircleDot,
  Pencil,
  RotateCcw,
  XCircle,
} from '@lucide/vue'
import { useSettingsStore } from '@/stores/settings'
import type { SyncLogEntry, SyncLogKind } from '@/sync/syncLog'

// What happened to sync since the app started, newest first, in plain
// words; `technical` adds each entry's kind and full time, for the expert view.
const props = defineProps<{ events: readonly SyncLogEntry[]; technical?: boolean }>()
const { t } = useI18n()
const settings = useSettingsStore()

const ICONS: Record<SyncLogKind, unknown> = {
  state: CircleDot,
  error: AlertTriangle,
  errorCleared: CircleCheck,
  queued: Pencil,
  sent: ArrowUpFromLine,
  rejected: XCircle,
  received: ArrowDownToLine,
  resyncStarted: RotateCcw,
  resyncDone: CircleCheck,
  resyncFailed: AlertTriangle,
}
const BAD: readonly SyncLogKind[] = ['error', 'rejected', 'resyncFailed']
const GOOD: readonly SyncLogKind[] = ['errorCleared', 'sent', 'received', 'resyncDone']

function text(e: SyncLogEntry): string {
  const count = e.count ?? 1
  switch (e.kind) {
    case 'state': {
      const state = t(`syncPanel.states.${e.state}`)
      return e.from ? t('syncPanel.log.state', { state }) : t('syncPanel.log.stateFirst', { state })
    }
    case 'error':
    case 'resyncFailed':
      return t(`syncPanel.log.${e.kind}`, { message: e.message ?? '' })
    case 'queued':
    case 'sent':
    case 'rejected':
    case 'received':
      return t(`syncPanel.log.${e.kind}`, { count }, count)
    default:
      return t(`syncPanel.log.${e.kind}`)
  }
}

const time = (iso: string) =>
  new Date(iso).toLocaleTimeString(settings.locale, {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    // the expert view tells apart what happened within one second
    ...(props.technical ? { fractionalSecondDigits: 3 as const } : {}),
  })

const rows = computed(() =>
  [...props.events].reverse().map((e) => ({
    ...e,
    icon: ICONS[e.kind],
    tone: BAD.includes(e.kind) ? 'bad' : GOOD.includes(e.kind) ? 'good' : '',
    text: text(e),
    time: time(e.at),
  })),
)
</script>

<template>
  <section class="timeline" data-test="sync-timeline">
    <!-- the expert view's section already names it -->
    <header v-if="!technical">
      <h3>{{ $t('syncPanel.timeline.title') }}</h3>
      <span class="muted">{{ $t('syncPanel.timeline.since') }}</span>
    </header>
    <p v-if="!rows.length" class="muted">{{ $t('syncPanel.timeline.empty') }}</p>
    <ol v-else>
      <li v-for="r in rows" :key="r.id" :class="r.tone" data-test="sync-event">
        <span class="dot" aria-hidden="true"><component :is="r.icon" :size="14" /></span>
        <span class="what">
          {{ r.text }}
          <code v-if="technical" class="kind">{{ r.kind }}</code>
        </span>
        <time :datetime="r.at" :title="r.at">{{ r.time }}</time>
      </li>
    </ol>
  </section>
</template>

<style scoped>
header {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: var(--space-2);
  margin-bottom: var(--space-2);
}
h3 {
  margin: 0;
  font-size: 0.95rem;
}
.muted {
  color: var(--text-muted);
  font-size: 0.8rem;
  margin: 0;
}
ol {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
}
li {
  --tone: var(--text-muted);
  display: grid;
  grid-template-columns: 24px minmax(0, 1fr) auto;
  align-items: start;
  gap: var(--space-2);
  padding: 6px 0;
  border-bottom: 1px solid var(--border);
}
li.good {
  --tone: var(--success);
}
li.bad {
  --tone: var(--danger);
}
.dot {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  border-radius: 50%;
  background: color-mix(in srgb, var(--tone) 14%, var(--surface));
  color: var(--tone);
}
.what {
  min-width: 0;
  overflow-wrap: anywhere;
  font-size: 0.88rem;
}
.kind {
  margin-left: var(--space-1);
  color: var(--text-muted);
  font-size: 0.75rem;
}
time {
  color: var(--text-muted);
  font-size: 0.78rem;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
</style>
