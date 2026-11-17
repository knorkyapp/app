<script setup lang="ts">
import { computed, onMounted } from 'vue'
import { useRouter } from 'vue-router'
import { Plus, Pencil } from '@lucide/vue'
import { useWorkspacesStore } from '@/stores/workspaces'
import { useClientsStore } from '@/stores/clients'
import BaseButton from '@/components/ui/BaseButton.vue'

const router = useRouter()
// Settings → Workspaces: every workspace, archived ones too, and where a new one
// is made. Most people only ever have the one they started with, so this lives
// here and in a workspace's "…" menu rather than in the sidebar.
const ws = useWorkspacesStore()
const clients = useClientsStore()

onMounted(() => Promise.all([ws.load(), ws.loadAll(), clients.loadAll()]))

// active client count per workspace
const clientCountByWorkspace = computed(() => {
  const map = new Map<string, number>()
  for (const c of clients.allItems) {
    if (c.archived) continue
    map.set(c.workspaceId, (map.get(c.workspaceId) ?? 0) + 1)
  }
  return map
})

const list = computed(() => ws.allItems)

function open(id: string) {
  router.push(`/workspace/${id}/edit`)
}
</script>

<template>
  <section class="section stack">
    <div class="head">
      <h2>{{ $t('nav.workspaces') }}</h2>
      <BaseButton
        variant="primary"
        data-test="add-workspace"
        @click="router.push('/workspaces/new')"
      >
        <Plus :size="16" />
        {{ $t('workspace.new') }}
      </BaseButton>
    </div>

    <p v-if="list.length === 0" class="card muted" data-test="workspaces-empty">
      {{ $t('workspace.empty') }}
    </p>

    <ul v-else class="cust-list">
      <!-- eslint-disable-next-line vuejs-accessibility/no-static-element-interactions, vuejs-accessibility/click-events-have-key-events -- the row click is a mouse shortcut for the button in the row -->
      <li
        v-for="w in list"
        :key="w.id"
        class="cust-row card"
        :class="{ archived: w.archived }"
        data-test="workspace-row"
        @click="open(w.id)"
      >
        <span class="dot" :style="{ background: w.color }">{{ w.icon }}</span>
        <div class="meta">
          <span class="name">{{ w.name }}</span>
          <span class="sub muted">
            {{ clientCountByWorkspace.get(w.id) ?? 0 }} {{ $t('workspace.clients') }}
          </span>
        </div>
        <BaseButton
          variant="plain"
          class="edit-btn"
          :data-test="`edit-workspace-${w.id}`"
          :title="$t('workspace.edit')"
          :aria-label="$t('workspace.editNamed', { name: w.name })"
          @click.stop="open(w.id)"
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
.head h2 {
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
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.sub {
  font-size: 0.78rem;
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
