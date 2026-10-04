<script setup lang="ts">
import { ChevronRight } from '@lucide/vue'
import type { Crumb } from '@/stores/breadcrumbs'

// Presentation only. What the trail says is decided by each page and carried by
// the breadcrumbs store; the status bar is the one place this is rendered.
defineProps<{ items: Crumb[] }>()
</script>

<template>
  <nav class="breadcrumbs" :aria-label="$t('nav.breadcrumb')" data-test="breadcrumbs">
    <template v-for="(it, i) in items" :key="i">
      <RouterLink v-if="it.to && i < items.length - 1" :to="it.to" class="crumb">
        {{ it.label }}
      </RouterLink>
      <span v-else class="crumb current" aria-current="page">{{ it.label }}</span>
      <ChevronRight v-if="i < items.length - 1" :size="12" class="sep" />
    </template>
  </nav>
</template>

<style scoped>
/* sized for the status bar, the only place this renders */
.breadcrumbs {
  display: flex;
  align-items: center;
  gap: 1px;
  min-width: 0;
  font-size: 0.72rem;
  /* not the inherited 1.5: the trail sits in a fixed-height bar, and a line box
     taller than the glyphs is what threw it off the toggle beside it */
  line-height: 1;
  color: var(--text-muted);
  white-space: nowrap;
  overflow: hidden;
}
.crumb {
  color: var(--text-muted);
  text-decoration: none;
  border-radius: var(--radius-sm);
  padding: 3px 4px;
  overflow: hidden;
  text-overflow: ellipsis;
}
.crumb:hover {
  color: var(--text);
  background: var(--surface-hover);
}
.crumb.current {
  color: var(--text);
  font-weight: 600;
  /* the trail's own end may be a long title; it yields before the ancestors do */
  min-width: 0;
}
.sep {
  color: var(--text-muted);
  flex: none;
}
</style>
