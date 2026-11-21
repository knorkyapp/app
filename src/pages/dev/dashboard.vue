<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { useClientsStore } from '@/stores/clients'
import DashboardGrid from '@/dashboard/DashboardGrid.vue'
import type { Widget, WidgetLayout } from '@/dashboard/widget'
import examples from '@/dashboard/fixtures/widgets.json'
import invalid from '@/dashboard/fixtures/invalid.json'

// Spike page for the agent-built dashboard: the example widgets from
// fixtures, plus two broken ones to show the fallback. Not linked anywhere,
// and gone from a production build.
const { t } = useI18n()
const router = useRouter()
if (!import.meta.env.DEV) void router.replace('/')

const clients = useClientsStore()
onMounted(() => clients.loadAll())

// the fixtures name "client-1"; here it is the first client with goals
const goalClient = computed(() => [...clients.lookup.values()].find((c) => c.goals.length)?.id)

const broken: Widget[] = [
  {
    id: 'w-invalid',
    title: 'Broken spec',
    layout: { x: 6, y: 8, w: 3, h: 2 },
    catalogVersion: 1,
    spec: invalid[2].spec,
  },
  {
    id: 'w-newer',
    title: 'From a newer app',
    layout: { x: 9, y: 8, w: 3, h: 2 },
    catalogVersion: 99,
    spec: { root: 'a', elements: { a: { type: 'Heatmap', props: {} } } },
  },
]

const widgets = ref<Widget[]>([...(examples as Widget[]), ...broken])
const shown = computed(() =>
  widgets.value.map((w) =>
    goalClient.value ? JSON.parse(JSON.stringify(w).replaceAll('client-1', goalClient.value)) : w,
  ),
)

function move(changes: { id: string; layout: WidgetLayout }[]): void {
  const next = new Map(changes.map((c) => [c.id, c.layout]))
  widgets.value = widgets.value.map((w) => ({ ...w, layout: next.get(w.id) ?? w.layout }))
}
</script>

<template>
  <div class="page stack">
    <h1>{{ t('widget.devTitle') }}</h1>
    <DashboardGrid :widgets="shown" @move="move" />
  </div>
</template>
