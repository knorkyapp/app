<script setup lang="ts">
import { ToggleGroupItem, ToggleGroupRoot } from 'reka-ui'
import { SOURCE_LOGOS } from '@/components/icons/sourceLogo'
import { ISSUE_SOURCES, SOURCE_NAME, type IssueSource } from '@/integrations/issues/types'

// Which provider the panel is looking at. Both are always offered, including the
// one that is not connected yet: hiding it would leave the feature invisible to
// anyone who has only ever configured the other.
defineProps<{ configured: Record<IssueSource, boolean> }>()

const source = defineModel<IssueSource>({ required: true })

// Clicking the selected source would clear the group; one is always chosen.
function pick(value: unknown) {
  if (typeof value === 'string' && value) source.value = value as IssueSource
}
</script>

<template>
  <ToggleGroupRoot
    type="single"
    class="switch"
    :model-value="source"
    :aria-label="$t('issues.source')"
    @update:model-value="pick"
  >
    <ToggleGroupItem
      v-for="s in ISSUE_SOURCES"
      :key="s"
      :value="s"
      class="tab"
      :class="{ active: s === source, off: !configured[s] }"
      :title="configured[s] ? undefined : $t('issues.notConnected')"
      :data-test="`issue-source-${s}`"
    >
      <component :is="SOURCE_LOGOS[s]" :size="13" />
      {{ SOURCE_NAME[s] }}
    </ToggleGroupItem>
  </ToggleGroupRoot>
</template>

<style scoped>
.switch {
  display: flex;
  gap: var(--space-1);
  padding: var(--space-1);
  background: var(--bg);
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
}
/* Sheds the global button fill: only the selected tab carries a surface, so the
   control reads as one segmented switch rather than two competing buttons. */
.tab {
  flex: 1 1 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: var(--space-2);
  padding: var(--space-1) var(--space-2);
  border: 1px solid transparent;
  background: transparent;
  color: var(--text-muted);
  font-size: 0.82rem;
  cursor: pointer;
}
.tab:hover {
  filter: none;
  color: var(--text);
}
.tab.active {
  background: var(--surface);
  border-color: var(--border);
  color: var(--text);
}
/* not connected yet: still selectable — picking it is how you find out why.
   Marked by a dashed outline, not by fading, which would cost its text the
   4.5:1 it needs */
.tab.off {
  border-style: dashed;
  border-color: var(--border);
}
</style>
