<script setup lang="ts">
import SkeletonArea from '@/components/skeleton/SkeletonArea.vue'
import SkeletonBone from '@/components/skeleton/SkeletonBone.vue'

// The reports overview's shape while its figures are read: the title with
// its line of numbers, the scope pills, the activity graph and two cards.
</script>

<template>
  <SkeletonArea class="reports-skeleton">
    <div class="sk-head">
      <SkeletonBone width="9rem" height="1.6rem" />
      <SkeletonBone width="14rem" height="0.85rem" />
    </div>
    <div class="sk-pills">
      <SkeletonBone v-for="w in [5, 7, 6]" :key="w" :width="`${w}rem`" height="1.75rem" round />
    </div>
    <div class="card sk-card">
      <SkeletonBone width="6rem" height="1rem" />
      <SkeletonBone height="8.5rem" />
    </div>
    <div class="card sk-card">
      <SkeletonBone width="8rem" height="1rem" />
      <SkeletonBone width="70%" height="0.9rem" />
      <SkeletonBone width="55%" height="0.9rem" />
      <SkeletonBone width="62%" height="0.9rem" />
    </div>
  </SkeletonArea>
</template>

<style scoped>
.reports-skeleton,
.sk-head,
.sk-card {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}
.sk-head {
  gap: var(--space-2);
}
.sk-pills {
  display: flex;
  gap: var(--space-2);
}
</style>
