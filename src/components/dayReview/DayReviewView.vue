<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { useDayReview } from '@/composables/useDayReview'
import type { DayTaskRow } from '@/utils/dayReview'
import DayReviewNav from '@/components/dayReview/DayReviewNav.vue'
import DayReviewRow from '@/components/dayReview/DayReviewRow.vue'
import DayReviewTotal from '@/components/dayReview/DayReviewTotal.vue'

// What was worked on one day — yesterday unless the URL says otherwise — one
// row per task, the day's total on top. Rendered in the side panel and on its
// full page, so it owns no page chrome.
const review = useDayReview()
const { t } = useI18n()
const colorOf = (row: DayTaskRow) => review.projectOf(row)?.color ?? 'var(--text-muted)'
const nameOf = (row: DayTaskRow) => review.taskOf(row)?.title.trim() || t('common.unnamedTask')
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
        @retime="review.retime(row, $event)"
      />
    </ul>
  </div>
</template>

<style scoped>
.rows {
  list-style: none;
  margin: 0;
  padding: 0;
}
</style>
