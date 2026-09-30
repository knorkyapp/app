<script setup lang="ts">
import DashboardView from '@/components/DashboardView.vue'
</script>

<template>
  <!-- no filter: all clients aggregated -->
  <DashboardView :client-id="null" />
</template>
