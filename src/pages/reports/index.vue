<script setup lang="ts">
import ReportsOverview from '@/components/reports/ReportsOverview.vue'
import { useReportScopeSync } from '@/composables/useReportScopeSync'
import { useScopeInAddress } from '@/composables/useScopeInAddress'

// What the page adds up lives in the address (?workspace=&client=&project=),
// so Back, reload and a bookmark keep it; none of them means everything.
const { scope, pick } = useScopeInAddress()

// the app's current client and project follow the report
useReportScopeSync(() => scope.value)
</script>

<template>
  <ReportsOverview :scope="scope" @pick="pick" />
</template>
