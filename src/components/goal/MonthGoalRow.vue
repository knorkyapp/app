<script setup lang="ts">
import { computed } from 'vue'
import { useFormat } from '@/composables/useFormat'
import { useSettingsStore } from '@/stores/settings'
import GoalSwitch from '@/components/GoalSwitch.vue'
import type { ClientGoal } from '@/domain/types'

// The collapsed work-goal card's first row: the month, which is what the goals
// are about, tracked against the goal in play. The switch picks that goal for
// the week below as well, so it sits here, in the first row.
defineProps<{
  monthMs: number
  goal: ClientGoal | null
  choices: { id: string; name: string }[]
}>()
const emit = defineEmits<{ pick: [id: string] }>()

const fmt = useFormat()
const settings = useSettingsStore()

const monthName = computed(() =>
  new Intl.DateTimeFormat(settings.locale, { month: 'long' }).format(new Date()),
)
// whole hours as "80h", as the month plan writes them
const hours = (ms: number) => fmt.duration(ms, { dropZeroMinutes: true })
</script>

<template>
  <div class="goal-head" data-test="goal-month-row">
    <span class="goal-title">
      {{ $t('goal.monthLabel') }}
      <span class="goal-range">{{ monthName }}</span>
    </span>
    <GoalSwitch
      v-if="choices.length > 1"
      class="head-switch"
      :choices="choices"
      :active-id="goal?.id ?? null"
      @select="emit('pick', $event)"
    />
    <span class="goal-compact-total" data-test="goal-month-total"
      >{{ hours(monthMs)
      }}<span v-if="goal" class="goal-target"> / {{ hours(goal.minutes * 60_000) }}</span></span
    >
  </div>
</template>

<style scoped src="./goalStrip.css"></style>
<style scoped src="./goalHead.css"></style>
