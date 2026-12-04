<script setup lang="ts">
import { useDayReview } from '@/composables/useDayReview'
import { useFormat } from '@/composables/useFormat'
import DayReviewNav from '@/components/dayReview/DayReviewNav.vue'
import DayReviewRow from '@/components/dayReview/DayReviewRow.vue'

// What was worked on one day — yesterday unless the URL says otherwise — one
// row per task, the day's total on top. Rendered in the side panel and on its
// full page, so it owns no page chrome.
const review = useDayReview()
const fmt = useFormat()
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

    <div class="total card" data-test="day-review-total">
      <span class="total-label">{{ $t('dayReview.total') }}</span>
      <strong class="total-time">{{ fmt.duration(review.totalMs.value) }}</strong>
    </div>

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
.total {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: var(--space-2);
}
.total-label {
  color: var(--text-muted);
  font-size: 0.85rem;
}
.total-time {
  font-size: 1.5rem;
  font-variant-numeric: tabular-nums;
}
.rows {
  list-style: none;
  margin: 0;
  padding: 0;
}
</style>
