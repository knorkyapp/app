<script setup lang="ts">
import SkeletonArea from '@/components/skeleton/SkeletonArea.vue'
import SkeletonBone from '@/components/skeleton/SkeletonBone.vue'

// The tasks page's shape while its first load runs: the header with its two
// lines, the project pills and a few task rows, where the real ones will be.
const ROWS = [62, 48, 70, 40, 56, 66]
</script>

<template>
  <SkeletonArea class="tasks-skeleton">
    <div class="sk-head">
      <SkeletonBone width="1.75rem" height="1.75rem" round />
      <div class="sk-title">
        <SkeletonBone width="12rem" height="1.4rem" />
        <SkeletonBone width="7rem" height="0.85rem" />
      </div>
    </div>
    <div class="sk-pills">
      <SkeletonBone v-for="w in [3, 6, 4.5]" :key="w" :width="`${w}rem`" height="1.75rem" round />
    </div>
    <div class="sk-rows">
      <div v-for="(w, i) in ROWS" :key="i" class="card sk-row">
        <SkeletonBone width="1.5rem" height="1.5rem" round />
        <SkeletonBone :width="`${w}%`" height="0.95rem" />
        <SkeletonBone class="sk-time" width="2.5rem" height="0.95rem" />
      </div>
    </div>
  </SkeletonArea>
</template>

<style scoped>
.tasks-skeleton,
.sk-rows {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}
.sk-rows {
  gap: var(--space-2);
}
.sk-head {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  min-height: 3.4rem;
}
.sk-title {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  flex: 1;
}
.sk-pills {
  display: flex;
  gap: var(--space-2);
}
.sk-row {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  padding: var(--space-2) var(--space-3);
  min-height: 2.75rem;
}
.sk-time {
  margin-left: auto;
}
</style>
