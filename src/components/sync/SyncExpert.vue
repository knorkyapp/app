<script setup lang="ts">
import { computed } from 'vue'
import { Copy, Check, RefreshCw } from '@lucide/vue'
import { useSyncStore } from '@/stores/sync'
import { useSyncDiagnostics } from '@/composables/useSyncDiagnostics'
import { useSyncFacts } from '@/composables/useSyncFacts'
import { useCopyFeedback } from '@/composables/useCopyFeedback'
import { diagnosticReport } from '@/sync/diagnosticReport'
import SyncFacts from './SyncFacts.vue'
import SyncQueueTable from './SyncQueueTable.vue'
import SyncTimeline from './SyncTimeline.vue'
import SyncServerCheck from './SyncServerCheck.vue'
import BaseButton from '@/components/ui/BaseButton.vue'

// Every detail the app knows about sync on this device, for developers:
// read again every few seconds while it is open.
const sync = useSyncStore()
const { details, failure, loaded, refresh } = useSyncDiagnostics()
const sections = useSyncFacts(details)
const { copied, copy } = useCopyFeedback()

const FACT_SECTIONS = ['connection', 'errors', 'identity', 'addresses', 'markers'] as const

const raw = computed(() => ({
  status: JSON.stringify(sync.status, null, 2),
  details: JSON.stringify(details.value, null, 2),
}))

function copyReport() {
  void copy(diagnosticReport(sync.status, details.value, sync.events, new Date().toISOString()))
}
</script>

<template>
  <div class="expert" data-test="sync-expert">
    <p class="hint">{{ $t('syncPanel.expertHint') }}</p>
    <div class="tools">
      <BaseButton variant="primary" data-test="sync-copy" @click="copyReport">
        <component :is="copied ? Check : Copy" :size="15" aria-hidden="true" />
        {{ copied ? $t('syncPanel.copied') : $t('syncPanel.copy') }}
      </BaseButton>
      <BaseButton data-test="sync-refresh" @click="refresh">
        <RefreshCw :size="15" aria-hidden="true" />
        {{ $t('syncPanel.refresh') }}
      </BaseButton>
    </div>
    <p class="hint small">{{ $t('syncPanel.copyHint') }}</p>

    <p v-if="failure" class="error" role="alert" data-test="sync-expert-failed">
      {{ $t('syncPanel.loadFailed', { message: failure }) }}
    </p>
    <p v-else-if="loaded && !details" class="hint" data-test="sync-expert-none">
      {{ $t('syncPanel.noRuntime') }}
    </p>

    <template v-if="sections && details">
      <SyncFacts
        v-for="key in FACT_SECTIONS"
        :id="key"
        :key="key"
        :title="$t(`syncPanel.sections.${key}`)"
        :facts="sections[key]"
      />
      <SyncQueueTable :queue="details.queue" />
    </template>

    <SyncServerCheck />

    <details class="block" open>
      <summary>{{ $t('syncPanel.sections.events') }}</summary>
      <div class="inner"><SyncTimeline :events="sync.events" technical /></div>
    </details>

    <details class="block" data-test="sync-raw">
      <summary>{{ $t('syncPanel.sections.raw') }}</summary>
      <div class="inner">
        <h4>{{ $t('syncPanel.raw.status') }}</h4>
        <pre>{{ raw.status }}</pre>
        <h4>{{ $t('syncPanel.raw.details') }}</h4>
        <pre>{{ raw.details }}</pre>
      </div>
    </details>
  </div>
</template>

<style scoped>
.expert {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}
.hint {
  margin: 0;
  color: var(--text-muted);
  font-size: 0.88rem;
}
.hint.small {
  margin-top: calc(-1 * var(--space-2));
  font-size: 0.78rem;
}
.tools {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}
.error {
  margin: 0;
  color: var(--danger);
}
.block {
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background: var(--surface);
}
.block > summary {
  padding: var(--space-2) var(--space-3);
  font-weight: 600;
  font-size: 0.9rem;
  cursor: pointer;
}
.inner {
  padding: 0 var(--space-3) var(--space-3);
}
h4 {
  margin: var(--space-2) 0 var(--space-1);
  font-size: 0.8rem;
  color: var(--text-muted);
}
pre {
  margin: 0;
  padding: var(--space-2);
  border-radius: var(--radius-sm);
  background: var(--bg);
  font-family: var(--font-mono, ui-monospace, SFMono-Regular, Menlo, Consolas, monospace);
  font-size: 0.75rem;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
</style>
