<script setup lang="ts">
import DashboardView from '@/components/DashboardView.vue'
import { useViewStore } from '@/stores/view'

const view = useViewStore()
</script>

<template>
  <!-- filtered to the selected client -->
  <DashboardView :client-id="view.selectedClientId" />
</template>
