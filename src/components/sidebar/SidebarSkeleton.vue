<script setup lang="ts">
import SkeletonArea from '@/components/skeleton/SkeletonArea.vue'
import SkeletonBone from '@/components/skeleton/SkeletonBone.vue'

// The sidebar's list while its workspaces, clients and projects are read:
// a workspace name and a few rows, each a colour dot and a name.
const ROWS = [7, 5.5, 8, 6]
</script>

<template>
  <SkeletonArea class="sidebar-skeleton">
    <SkeletonBone class="label sk-ws" width="5rem" height="0.7rem" />
    <div v-for="(w, i) in ROWS" :key="i" class="sk-row">
      <SkeletonBone width="1.25rem" height="1.25rem" round />
      <SkeletonBone class="label" :width="`${w}rem`" height="0.8rem" />
    </div>
  </SkeletonArea>
</template>

<style scoped>
.sidebar-skeleton {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  padding: var(--space-1) var(--space-2);
}
.sk-ws {
  margin: var(--space-1) 0;
}
.sk-row {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  min-height: 1.75rem;
}
</style>
