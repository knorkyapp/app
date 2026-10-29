<script setup lang="ts">
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import DashboardView from '@/components/DashboardView.vue'
import { scopeFromQuery } from '@/utils/reportScope'

// What the page adds up lives in the address (?workspace=&client=&project=),
// so Back, reload and a bookmark keep it; none of them means everything.
const route = useRoute()
const scope = computed(() => scopeFromQuery(route.query))
</script>

<template>
  <DashboardView :scope="scope" />
</template>
