<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import WorkGoalCard from '@/components/WorkGoalCard.vue'
import { useClientsStore } from '@/stores/clients'
import { useSettingsStore } from '@/stores/settings'
import { goalCardRange, useDashboardStats } from '@/composables/useDashboardStats'
import { clientScope } from '@/utils/reportScope'
import type { GoalCardProps } from '../catalog/props'

// The Tasks page's goal card, for any client: the same component and the
// same figures, so the dashboard and the app never disagree.
// one object prop: Vue's compiler cannot read props from a z.infer type
const props = defineProps<{ config: GoalCardProps }>()
const { t } = useI18n()
const clients = useClientsStore()
onMounted(() => clients.loadAll())

const client = computed(() => clients.lookup.get(props.config.clientId) ?? null)
const settings = useSettingsStore()
const expanded = ref(props.config.variant === 'full')
// this month and week; the expanded card can go back to any month
const { daily, weekMs, monthMs, loaded } = useDashboardStats(
  () => clientScope(props.config.clientId),
  () => goalCardRange(expanded.value, settings.weekStart),
)
</script>

<template>
  <WorkGoalCard
    v-if="client && client.goals.length"
    bare
    toggleable
    :goals="client.goals"
    :week-ms="weekMs"
    :month-ms="monthMs"
    :daily="daily"
    :compact="!expanded"
    @toggle="expanded = !expanded"
  />
  <p v-else-if="loaded && clients.loaded" class="goal-empty">
    {{ client ? t('widget.noGoals', { client: client.name }) : t('widget.clientGone') }}
  </p>
</template>

<style scoped>
.goal-empty {
  margin: 0;
  color: var(--text-muted);
}
</style>
