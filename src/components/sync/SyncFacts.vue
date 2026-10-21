<script setup lang="ts">
import type { SyncFact } from '@/composables/useSyncFacts'

// A titled, foldable block of labelled lines in the expert view.
defineProps<{ title: string; facts: readonly SyncFact[]; id: string }>()
</script>

<template>
  <details class="block" open :data-test="`sync-facts-${id}`">
    <summary>{{ title }}</summary>
    <dl>
      <div v-for="(f, i) in facts" :key="i" class="row" :class="f.tone">
        <dt>{{ f.label ? $t(`syncPanel.facts.${f.label}`) : '' }}</dt>
        <dd :class="{ mono: f.mono }" :data-test="f.label ? `sync-fact-${f.label}` : undefined">
          {{ f.value }}
        </dd>
      </div>
    </dl>
  </details>
</template>

<style scoped>
.block {
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background: var(--surface);
}
summary {
  padding: var(--space-2) var(--space-3);
  font-weight: 600;
  font-size: 0.9rem;
  cursor: pointer;
}
dl {
  margin: 0;
  padding: 0 var(--space-3) var(--space-2);
}
.row {
  display: grid;
  grid-template-columns: minmax(0, 11rem) minmax(0, 1fr);
  gap: var(--space-3);
  padding: 4px 0;
  border-top: 1px solid var(--border);
  font-size: 0.85rem;
}
.row:has(dt:empty) {
  border-top: none;
  padding-top: 0;
}
dt {
  color: var(--text-muted);
}
dd {
  margin: 0;
  min-width: 0;
  overflow-wrap: anywhere;
}
.mono {
  font-family: var(--font-mono, ui-monospace, SFMono-Regular, Menlo, Consolas, monospace);
  font-size: 0.8rem;
}
.good dd {
  color: var(--success);
}
.bad dd {
  color: var(--danger);
}
@media (max-width: 440px) {
  .row {
    grid-template-columns: minmax(0, 1fr);
    gap: 0;
  }
}
</style>
