<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { ChevronLeft, ChevronRight } from '@lucide/vue'
import { useSettingsStore } from '@/stores/settings'
import { dayRange } from '@/utils/dayReview'
import { formatDate } from '@/utils/datetime'
import BaseButton from '@/components/ui/BaseButton.vue'

// The day under review and the steps to the one before or after it. The
// step forward stops at today; "Today" jumps there from further back.
const props = defineProps<{ day: string; today: string; yesterday: string }>()
const emit = defineEmits<{ previous: []; next: []; pick: [day: string] }>()

const { t } = useI18n()
const settings = useSettingsStore()

const isToday = computed(() => props.day === props.today)
/** "Today", "Yesterday", or the weekday. */
const name = computed(() => {
  if (isToday.value) return t('dayReview.today')
  if (props.day === props.yesterday) return t('dayReview.yesterday')
  const start = new Date(dayRange(props.day).from)
  return new Intl.DateTimeFormat(settings.locale, { weekday: 'long' }).format(start)
})
const date = computed(() =>
  formatDate(dayRange(props.day).from, settings.dateFormat, settings.locale),
)
</script>

<template>
  <div class="day-nav" data-test="day-review-nav">
    <BaseButton
      variant="ghost"
      size="sm"
      icon
      data-test="day-review-previous"
      :title="$t('dayReview.previous')"
      :aria-label="$t('dayReview.previous')"
      @click="emit('previous')"
    >
      <ChevronLeft :size="16" />
    </BaseButton>
    <p class="day-label" aria-live="polite" data-test="day-review-day">
      <strong>{{ name }}</strong>
      <span class="date">{{ date }}</span>
    </p>
    <BaseButton
      variant="ghost"
      size="sm"
      icon
      data-test="day-review-next"
      :disabled="isToday"
      :title="$t('dayReview.next')"
      :aria-label="$t('dayReview.next')"
      @click="emit('next')"
    >
      <ChevronRight :size="16" />
    </BaseButton>
    <BaseButton
      v-if="!isToday"
      variant="outline"
      size="sm"
      class="jump"
      data-test="day-review-today"
      @click="emit('pick', today)"
    >
      {{ $t('dayReview.today') }}
    </BaseButton>
  </div>
</template>

<style scoped>
.day-nav {
  display: flex;
  align-items: center;
  gap: var(--space-1);
}
.day-label {
  display: flex;
  align-items: baseline;
  gap: var(--space-2);
  min-width: 0;
  margin: 0;
  white-space: nowrap;
}
.day-label .date {
  color: var(--text-muted);
  font-size: 0.85rem;
  font-variant-numeric: tabular-nums;
}
.jump {
  margin-left: auto;
}
</style>
