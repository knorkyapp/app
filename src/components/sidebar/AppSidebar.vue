<script setup lang="ts">
import { ref } from 'vue'
import { useRouter } from 'vue-router'
import { LayoutDashboard, Plus } from '@lucide/vue'
import { useSettingsStore } from '@/stores/settings'
import { useProjectsStore } from '@/stores/projects'
import { useSidebarTree } from '@/composables/useSidebarTree'
import { useSidebarNavigation } from '@/composables/useSidebarNavigation'
import type { SidebarDrag } from '@/composables/useSidebarWidth'
import ProjectModal from '@/components/ProjectModal.vue'
import SidebarAccount from '@/components/SidebarAccount.vue'
import SidebarWorkspace from './SidebarWorkspace.vue'
import SidebarResizeHandle from './SidebarResizeHandle.vue'

// The left sidebar: the dashboard link, the workspaces with their clients,
// the account at its foot, and the seam that sets its width.
defineProps<{ width: number; drag: SidebarDrag }>()

const router = useRouter()
const settings = useSettingsStore()
const projects = useProjectsStore()
const tree = useSidebarTree()
const nav = useSidebarNavigation()

// "Add project" from a workspace's menu: a project with no client.
const newProjectIn = ref<string | null>(null)
async function onNewProject(payload: { name: string; color: string }) {
  const wsId = newProjectIn.value
  newProjectIn.value = null
  if (!wsId) return
  const created = await projects.create({ ...payload, clientId: null, workspaceId: wsId })
  if (created) nav.pickLooseProject(created.id)
}
</script>

<template>
  <aside class="sidebar" :class="{ collapsed: settings.sidebarCollapsed }">
    <nav>
      <RouterLink to="/dashboard" class="navlink" :title="$t('nav.dashboard')">
        <LayoutDashboard :size="16" />
        <span class="label">{{ $t('nav.dashboard') }}</span>
      </RouterLink>
      <button
        class="add-ws-top"
        data-test="add-workspace-btn"
        :title="$t('workspace.new')"
        @click="router.push('/workspaces/new')"
      >
        <Plus :size="16" />
      </button>
    </nav>

    <div class="workspaces">
      <p v-if="tree.workspaces.value.length === 0" class="muted empty-hint label">
        {{ $t('nav.addWorkspaceHint') }}
      </p>
      <SidebarWorkspace
        v-for="w in tree.workspaces.value"
        :key="w.id"
        :workspace="w"
        :tree="tree"
        @add-project="newProjectIn = w.id"
      />
    </div>
    <SidebarAccount :collapsed="settings.sidebarCollapsed" />
    <SidebarResizeHandle v-if="!settings.sidebarCollapsed" :width="width" :drag="drag" />
    <Teleport to="body">
      <ProjectModal
        v-if="newProjectIn"
        :title="$t('workspace.newProject')"
        @submit="onNewProject"
        @close="newProjectIn = null"
      />
    </Teleport>
  </aside>
</template>

<style scoped>
.sidebar {
  position: relative; /* the resize handle sits on its right seam */
  background: var(--surface);
  padding: var(--space-4);
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
  min-height: 0;
}
nav {
  display: flex;
  align-items: center;
  gap: var(--space-1);
}
.navlink {
  flex: 1 1 auto;
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-2) var(--space-3);
  border-radius: var(--radius);
  color: var(--text-muted);
  text-decoration: none;
  font-weight: 500;
}
.navlink:hover {
  background: var(--surface-hover);
  color: var(--text);
}
.navlink.router-link-active {
  background: var(--primary-soft);
  color: var(--primary);
}
.add-ws-top {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  padding: 0;
  border: none;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
  transition:
    background 0.12s ease,
    color 0.12s ease;
}
.add-ws-top:hover {
  background: var(--surface-hover);
  color: var(--text);
}
.workspaces {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
  flex: 1 1 auto;
  min-height: 0;
  overflow: auto;
}
.empty-hint {
  font-size: 0.8rem;
  padding: var(--space-2) var(--space-3);
  margin: 0;
}

/* ---- collapsed (icons-only) sidebar; the rows are child components ---- */
.sidebar.collapsed {
  padding: var(--space-3) var(--space-2);
  align-items: stretch;
}
.sidebar.collapsed .label,
.sidebar.collapsed .empty-hint,
.sidebar.collapsed :deep(.label),
.sidebar.collapsed :deep(.empty-hint) {
  display: none;
}
.sidebar.collapsed .navlink,
.sidebar.collapsed :deep(.custlink) {
  justify-content: center;
  padding: var(--space-2);
  gap: 0;
}
/* no add-client / add-workspace / settings buttons while collapsed */
.sidebar.collapsed .add-ws-top,
.sidebar.collapsed :deep(.section-head),
.sidebar.collapsed :deep(.cog) {
  display: none;
}
.sidebar.collapsed :deep(.dot) {
  width: 26px;
  height: 26px;
  font-size: 15px;
}
</style>
