<script setup lang="ts">
import { computed, type Component } from 'vue'
import { CircleAlert, CircleCheck, CircleDashed } from '@lucide/vue'
import type { ConfigurationState } from '@/integrations/issues/types'

// One integration, boxed. Two providers in a flat column read as one long form
// where nothing says which field belongs to which service — the box is what
// makes that obvious before a single word is read.
const props = defineProps<{
  /** which provider this is, for styling hooks and tests */
  source: string
  name: string
  logo: Component
  state: ConfigurationState
}>()

// Icon *and* wording differ per state, not just colour: "connected" has to
// survive being read by someone who cannot tell the tints apart.
const STATUS = {
  ready: { icon: CircleCheck, key: 'integrations.statusReady', tone: 'ready' },
  noToken: { icon: CircleDashed, key: 'integrations.statusNoToken', tone: 'off' },
  noScope: { icon: CircleAlert, key: 'integrations.statusNoScope', tone: 'warn' },
} as const satisfies Record<ConfigurationState, unknown>

const status = computed(() => STATUS[props.state])
</script>

<template>
  <section class="provider" data-test="provider-card" :data-source="source" :data-state="state">
    <header class="head">
      <component :is="logo" :size="15" class="mark" />
      <h3 class="name">{{ name }}</h3>
      <span class="status" :class="status.tone" data-test="provider-status">
        <component :is="status.icon" :size="13" />
        {{ $t(status.key) }}
      </span>
    </header>

    <div class="body">
      <slot />
    </div>
  </section>
</template>

<style scoped>
.provider {
  /* its own surface, one step up from the page, so the two providers read as
     two things rather than one long form */
  border: 1px solid var(--border);
  /* --radius-lg is what the app's other wells use; there is no --radius-md */
  border-radius: var(--radius-lg);
  background: var(--surface);
  overflow: hidden;
}
.head {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-3);
  border-bottom: 1px solid var(--border);
}
.mark {
  flex: none;
  color: var(--text-muted);
}
.name {
  flex: 1 1 auto;
  min-width: 0;
  margin: 0;
  font-size: 0.95rem;
}
/* Status sits in the header, opposite the name: the one thing worth knowing
   without reading the fields below it. */
.status {
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  padding: var(--space-1) var(--space-2);
  border: 1px solid transparent;
  border-radius: 999px;
  font-size: 0.75rem;
  white-space: nowrap;
}
.status.ready {
  color: var(--primary);
  border-color: color-mix(in srgb, var(--primary) 40%, transparent);
  background: var(--primary-soft);
}
.status.warn {
  color: var(--text);
  border-color: var(--border);
  background: var(--bg);
}
.status.off {
  color: var(--text-muted);
  border-color: var(--border);
}
.body {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  padding: var(--space-3);
}
</style>
