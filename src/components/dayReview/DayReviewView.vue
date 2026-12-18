<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import { useDayReview } from '@/composables/useDayReview'
import { useDayAgentWork } from '@/composables/useDayAgentWork'
import { useTasksStore } from '@/stores/tasks'
import { taskColor, type DayTaskRow } from '@/utils/dayReview'
import DayReviewNav from '@/components/dayReview/DayReviewNav.vue'
import DayReviewRow from '@/components/dayReview/DayReviewRow.vue'
import DayReviewTotal from '@/components/dayReview/DayReviewTotal.vue'
import DayReviewAgents from '@/components/dayReview/DayReviewAgents.vue'

// What was worked on one day — yesterday unless the URL says otherwise — one
// row per task, the day's total on top, then what the coding agents did that
// day. Each task has its own colour in the bar and the list; pointing at one
// lights the other. Rendered in the side panel and on its full page, so it
// owns no page chrome.
const review = useDayReview()
const agents = useDayAgentWork(review.day)
const tasks = useTasksStore()
const route = useRoute()
const router = useRouter()
const { t } = useI18n()

const colors = computed(
  () => new Map(review.rows.value.map((row, i) => [row.taskId, taskColor(i)])),
)
const colorOf = (row: DayTaskRow) => colors.value.get(row.taskId) ?? 'var(--text-muted)'
const nameOf = (row: DayTaskRow) => review.taskOf(row)?.title.trim() || t('common.unnamedTask')
const highlighted = ref<string | null>(null)

/** The task's page; the side panel and its day stay open beside it. */
function open(taskId: string): void {
  const { panel, day } = route.query
  void router.push({ path: `/task/${taskId}/edit`, query: { panel, day } })
}
</script>

<template>
  <div class="day-review stack" data-test="day-review">
    <DayReviewNav
      :day="review.day.value"
      :today="review.today.value"
      :yesterday="review.yesterday.value"
      @previous="review.previous()"
      @next="review.next()"
      @pick="review.setDay($event)"
    />

    <DayReviewTotal
      :total-ms="review.totalMs.value"
      :rows="review.rows.value"
      :color-of="colorOf"
      :name-of="nameOf"
      :highlighted="highlighted"
      @hover="highlighted = $event"
    />

    <p v-if="review.loading.value && !review.rows.value.length" class="muted">
      {{ $t('dayReview.loading') }}
    </p>
    <p v-else-if="!review.rows.value.length" class="muted" data-test="day-review-empty">
      {{ $t('dayReview.empty') }}
    </p>
    <ul v-else class="rows" data-test="day-review-rows">
      <DayReviewRow
        v-for="row in review.rows.value"
        :key="row.taskId"
        :row="row"
        :task="review.taskOf(row)"
        :project="review.projectOf(row)"
        :color="colorOf(row)"
        :highlighted="highlighted === row.taskId"
        @retime="review.retime(row, $event)"
        @open="open(row.taskId)"
        @hover="highlighted = $event ? row.taskId : null"
      />
    </ul>

    <DayReviewAgents
      :groups="agents.groups.value"
      :totals="agents.totals.value"
      :task-of="(id) => tasks.lookup.get(id) ?? null"
      :color-of="(id) => colors.get(id) ?? null"
      :highlighted="highlighted"
      @open="open"
      @hover="highlighted = $event"
    />
  </div>
</template>

<style scoped>
.rows {
  list-style: none;
  margin: 0;
  padding: 0;
}
</style>
