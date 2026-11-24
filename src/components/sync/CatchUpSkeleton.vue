<script setup lang="ts">
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import TasksPageSkeleton from '@/components/tasks/TasksPageSkeleton.vue'
import ReportsSkeleton from '@/components/reports/ReportsSkeleton.vue'

// The page's place while the web app waits for its first sync of this launch
// (`sync/catchUp.ts`): the reports page's shape there, the tasks page's
// everywhere else. The page itself mounts once the data is current, so it
// never shows the browser's old copy first.
const route = useRoute()
const reports = computed(() => route.path.startsWith('/reports'))
</script>

<template>
  <section class="page stack" data-test="catch-up">
    <ReportsSkeleton v-if="reports" />
    <TasksPageSkeleton v-else />
  </section>
</template>
