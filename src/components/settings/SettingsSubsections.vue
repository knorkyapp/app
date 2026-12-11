<script setup lang="ts">
import { ChevronRight } from '@lucide/vue'
import { isTauri } from '@/storage'
import { availableChildren } from '@/settings/tree'

// The sections under a parent, as links: what a parent page offers when it has
// little or nothing of its own.
const props = defineProps<{ parent: string }>()

const sections = availableChildren(props.parent, isTauri())
</script>

<template>
  <ul class="sub-links" :data-test="`${parent}-subsections`">
    <li v-for="n in sections" :key="n.id">
      <RouterLink :to="n.path" :data-sub="n.id">
        {{ $t(n.labelKey) }}
        <ChevronRight :size="16" />
      </RouterLink>
    </li>
  </ul>
</template>

<style scoped>
.sub-links {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
}
.sub-links a {
  display: flex;
  align-items: center;
  justify-content: space-between;
  min-height: 44px;
  padding: 0 var(--space-3);
  border-radius: var(--radius-sm);
  color: var(--text);
  text-decoration: none;
}
.sub-links a:hover {
  background: var(--surface-hover);
}
</style>
