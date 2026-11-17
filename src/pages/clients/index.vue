<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { Plus, Pencil } from '@lucide/vue'
import { getRepository } from '@/storage'
import { useClientsStore } from '@/stores/clients'
import { useProjectsStore } from '@/stores/projects'
import { useTasksStore } from '@/stores/tasks'
import { useSettingsStore } from '@/stores/settings'
import { useViewStore } from '@/stores/view'
import { useSyncStore } from '@/stores/sync'
import { useFormat } from '@/composables/useFormat'
import { useBreadcrumbs } from '@/composables/useBreadcrumbs'
import { isDefaultProject } from '@/domain/defaultProject'
import type { TimeEntry } from '@/domain/types'
import BaseButton from '@/components/ui/BaseButton.vue'

const { t } = useI18n()
const router = useRouter()
const clients = useClientsStore()
const projects = useProjectsStore()
const tasks = useTasksStore()
const settings = useSettingsStore()
const view = useViewStore()
const sync = useSyncStore()
const fmt = useFormat()

useBreadcrumbs(() => [{ label: t('nav.clients') }])

const entries = ref<TimeEntry[]>([])

async function reload() {
  const repo = await getRepository()
  await Promise.all([clients.load(), clients.loadAll(), projects.loadAll(), tasks.loadAll()])
  entries.value = await repo.listEntries({
    from: '1970-01-01T00:00:00.000Z',
    to: '2999-12-31T00:00:00.000Z',
  })
}

onMounted(reload)
// `entries` is fetched straight from the repository, not through a store that
// `reloadSynced` refreshes, so another device's change needs its own re-fetch
// here.
watch(() => sync.revision, reload)

// total tracked ms per client (finished entries only)
const trackedByClient = computed(() => {
  const map = new Map<string, number>()
  for (const e of entries.value) {
    if (!e.endTime) continue
    const task = tasks.lookup.get(e.taskId)
    const cid = task ? projects.lookup.get(task.projectId)?.clientId : undefined
    if (!cid) continue
    map.set(cid, (map.get(cid) ?? 0) + e.durationMs)
  }
  return map
})

// active project count per client
const projectCountByClient = computed(() => {
  const map = new Map<string, number>()
  for (const p of projects.lookup.values()) {
    // its tasks without a project are no project of its own
    if (!p.clientId || p.archived || isDefaultProject(p)) continue
    map.set(p.clientId, (map.get(p.clientId) ?? 0) + 1)
  }
  return map
})

// active first; archived appended only when the setting is on
const list = computed(() => (settings.showArchivedClients ? clients.allItems : clients.items))

function open(id: string) {
  view.selectClient(id)
  router.push('/')
}
function edit(e: Event, id: string) {
  e.stopPropagation()
  router.push(`/client/${id}/edit`)
}
</script>

<template>
  <section class="page stack">
    <div class="head">
      <h1>{{ $t('nav.clients') }}</h1>
      <BaseButton variant="primary" data-test="add-client" @click="router.push('/clients/new')">
        <Plus :size="16" />
        {{ $t('client.add') }}
      </BaseButton>
    </div>

    <p v-if="list.length === 0" class="card muted" data-test="clients-empty">
      {{ $t('client.empty') }}
    </p>

    <ul v-else class="cust-list">
      <!-- eslint-disable-next-line vuejs-accessibility/no-static-element-interactions, vuejs-accessibility/click-events-have-key-events -- the row click is a mouse extra: the name is a button that opens the client -->
      <li
        v-for="c in list"
        :key="c.id"
        class="cust-row card"
        :class="{ archived: c.archived }"
        data-test="client-row"
        @click="open(c.id)"
      >
        <span class="dot" :style="{ background: c.color }">{{ c.icon }}</span>
        <div class="meta">
          <BaseButton
            variant="plain"
            class="name"
            :data-test="`open-client-${c.id}`"
            @click.stop="open(c.id)"
          >
            {{ c.name }}
          </BaseButton>
          <span class="sub muted">
            {{ $t('client.projects', projectCountByClient.get(c.id) ?? 0) }}
          </span>
        </div>
        <div class="tracked">
          <span class="tracked-val">{{ fmt.duration(trackedByClient.get(c.id) ?? 0) }}</span>
          <span class="tracked-lbl muted">{{ $t('client.tracked') }}</span>
        </div>
        <BaseButton
          variant="plain"
          class="edit-btn"
          :data-test="`edit-client-${c.id}`"
          :title="$t('client.edit')"
          :aria-label="$t('client.editNamed', { name: c.name })"
          @click="edit($event, c.id)"
        >
          <Pencil :size="15" />
        </BaseButton>
      </li>
    </ul>
  </section>
</template>

<style scoped>
.head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-4);
}
.head h1 {
  margin: 0;
}
.cust-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}
.cust-row {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  cursor: pointer;
  transition:
    border-color 0.12s ease,
    background 0.12s ease;
}
.cust-row:hover {
  border-color: color-mix(in srgb, var(--primary) 45%, var(--border));
  background: color-mix(in srgb, var(--primary) 4%, var(--surface));
}
.cust-row.archived {
  opacity: 0.6;
  font-style: italic;
}
.cust-row.archived .dot {
  filter: grayscale(1);
}
.dot {
  width: 34px;
  height: 34px;
  border-radius: 50%;
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 18px;
  line-height: 1;
  color: #fff;
}
.meta {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
  flex: 1 1 auto;
}
.name {
  padding: 0;
  border: none;
  background: none;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.sub {
  font-size: 0.78rem;
}
.tracked {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 1px;
  flex: 0 0 auto;
}
.tracked-val {
  font-variant-numeric: tabular-nums;
  font-weight: 600;
}
.tracked-lbl {
  font-size: 0.72rem;
  text-transform: uppercase;
  letter-spacing: 0.04em;
}
.edit-btn {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  padding: 0;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--surface);
  color: var(--text-muted);
  cursor: pointer;
  transition:
    background 0.12s ease,
    color 0.12s ease;
}
.edit-btn:hover {
  background: var(--surface-hover);
  color: var(--text);
}
</style>
