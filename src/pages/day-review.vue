<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import DayReviewView from '@/components/dayReview/DayReviewView.vue'
import { useBreadcrumbs } from '@/composables/useBreadcrumbs'

// The day review at the content's full width: where the side panel's
// "full screen" button goes.
const { t } = useI18n()
useBreadcrumbs(() => [{ label: t('dayReview.title') }])
</script>

<template>
  <div class="page stack day-review-page">
    <h1>{{ $t('dayReview.title') }}</h1>
    <DayReviewView />
  </div>
</template>

<style scoped>
.day-review-page {
  max-width: 640px;
}
</style>
