<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ChartColumn, LayoutDashboard, Plus, StickyNote, Sun } from '@lucide/vue'
import { useUiStore } from '@/stores/ui'
import { useViewStore } from '@/stores/view'
import { useAccountStore } from '@/stores/account'
import { usePlanStore } from '@/stores/plan'
import { useSidebarMode } from '@/composables/useSidebarMode'
import { useSidebarTree } from '@/composables/useSidebarTree'
import { useDataLoading } from '@/composables/useDataLoading'
import { useNewLooseProject } from '@/composables/useNewLooseProject'
import { useBackCloses } from '@/composables/useBackCloses'
import type { SidebarDrag } from '@/composables/useSidebarWidth'
import ProjectModal from '@/components/ProjectModal.vue'
import SidebarSkeleton from './SidebarSkeleton.vue'
import SidebarAccount from '@/components/SidebarAccount.vue'
import SidebarFeedback from '@/components/SidebarFeedback.vue'
import SidebarDrawerHead from './SidebarDrawerHead.vue'
import SidebarWorkspace from './SidebarWorkspace.vue'
import SidebarResizeHandle from './SidebarResizeHandle.vue'
import BaseButton from '@/components/ui/BaseButton.vue'

// The left sidebar: the dashboard link, the workspaces with their clients,
// the account at its foot, and the seam that sets its width. On a phone it is
// a panel that slides in over the content, behind a backdrop.
defineProps<{ width: number; drag: SidebarDrag }>()

const router = useRouter()
const route = useRoute()
const ui = useUiStore()
const view = useViewStore()
// the dashboard the AI chat builds: there for an account whose plan has it
const account = useAccountStore()
const plan = usePlanStore()
const mode = useSidebarMode()
const tree = useSidebarTree()
const loading = useDataLoading()
// The list appears once workspaces, clients and projects are all read, so it
// does not grow row by row; a skeleton holds its place until then.
const listLoading = computed(
  () => loading.workspaces.value || loading.clients.value || loading.projects.value,
)
const newLoose = useNewLooseProject()

// "Add project" from a workspace's menu: a project with no client. On a
// phone the panel closes first, so the dialog is all there is to see.
const newProjectIn = ref<string | null>(null)
function addProject(wsId: string) {
  ui.closeDrawer()
  newProjectIn.value = wsId
}
async function onNewProject(payload: { name: string; color: string }) {
  const wsId = newProjectIn.value
  newProjectIn.value = null
  if (!wsId) return
  await newLoose.create(payload, wsId)
}

// On a phone, picking anything — a page, a client, a project — closes the
// panel, so what was picked is what the user sees next.
watch(
  () => [route.fullPath, view.selectedClientId, view.selectedLooseProjectId],
  () => ui.closeDrawer(),
)
// On a phone, Back closes the panel rather than leaving the page under it.
useBackCloses(
  () => ui.closeDrawer(),
  () => mode.isPhone.value && ui.drawerOpen,
)
</script>

<template>
  <!-- eslint-disable-next-line vuejs-accessibility/no-static-element-interactions, vuejs-accessibility/click-events-have-key-events -- the backdrop click is the mouse route; Back and picking a page close the drawer, and the menu button toggles it -->
  <div
    v-if="mode.isPhone.value && ui.drawerOpen"
    class="drawer-backdrop"
    data-test="sidebar-backdrop"
    @click="ui.closeDrawer()"
  />
  <aside
    class="sidebar"
    :class="{
      collapsed: mode.collapsed.value,
      drawer: mode.isPhone.value,
      open: mode.isPhone.value && ui.drawerOpen,
    }"
    data-test="sidebar"
  >
    <SidebarDrawerHead v-if="mode.isPhone.value" />
    <nav>
      <RouterLink to="/my-day" class="navlink" data-test="nav-my-day" :title="$t('myDay.title')">
        <Sun :size="16" />
        <span class="label">{{ $t('myDay.title') }}</span>
      </RouterLink>
      <RouterLink to="/notes" class="navlink" data-test="nav-notes" :title="$t('notes.title')">
        <StickyNote :size="16" />
        <span class="label">{{ $t('notes.title') }}</span>
      </RouterLink>
      <RouterLink to="/reports" class="navlink" :title="$t('nav.reports')">
        <ChartColumn :size="16" />
        <span class="label">{{ $t('nav.reports') }}</span>
      </RouterLink>
      <RouterLink
        v-if="plan.aiChat && account.signedIn"
        to="/dashboard"
        class="navlink"
        data-test="nav-dashboard"
        :title="$t('aiChat.dashboard.title')"
      >
        <LayoutDashboard :size="16" />
        <span class="label">{{ $t('aiChat.dashboard.title') }}</span>
      </RouterLink>
    </nav>

    <div class="workspaces">
      <SidebarSkeleton v-if="listLoading" />
      <template v-else-if="tree.workspaces.value.length === 0">
        <!-- no "+" up here any more: new workspaces are made in Settings and
             a workspace's "…" menu, and with none at all, right here -->
        <BaseButton
          variant="ghost"
          class="empty-hint label new-ws"
          data-test="sidebar-new-workspace"
          @click="router.push('/workspaces/new')"
        >
          <Plus :size="14" />
          {{ $t('workspace.new') }}
        </BaseButton>
      </template>
      <template v-else>
        <SidebarWorkspace
          v-for="w in tree.workspaces.value"
          :key="w.id"
          :workspace="w"
          :tree="tree"
          @add-project="addProject(w.id)"
        />
      </template>
    </div>
    <SidebarFeedback :collapsed="mode.collapsed.value" />
    <SidebarAccount :collapsed="mode.collapsed.value" />
    <SidebarResizeHandle
      v-if="!mode.collapsed.value && !mode.isPhone.value"
      :width="width"
      :drag="drag"
    />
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
  /* narrow at the sides: the names need the width more than the margin does */
  padding: var(--space-4) var(--space-2);
  /* every row's content starts this far inside its own box, so the logo,
     the Dashboard icon, a workspace's name and its clients share one edge */
  --row-inset: var(--space-3);
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
  min-height: 0;
}
/* one row per link, like the workspaces' rows below: side by side, three
   links shared one row, and a longer label ("Mein Tag") wrapped */
nav {
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.navlink {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-2) var(--row-inset);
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
.new-ws {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  align-self: flex-start;
}
.new-ws:hover {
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

/* ---- phone: a panel that slides in from the left, over the content ---- */
.sidebar.drawer {
  position: fixed;
  top: 0;
  bottom: 0;
  left: 0;
  z-index: 60;
  width: min(300px, 85vw);
  box-shadow: 0 0 24px rgba(20, 30, 50, 0.22);
  transform: translateX(-100%);
  visibility: hidden;
  transition:
    transform 0.2s ease,
    visibility 0s linear 0.2s;
}
.sidebar.drawer.open {
  transform: none;
  visibility: visible;
  transition: transform 0.2s ease;
}
.drawer-backdrop {
  position: fixed;
  inset: 0;
  z-index: 59;
  background: rgba(10, 15, 25, 0.35);
}
@media (prefers-reduced-motion: reduce) {
  .sidebar.drawer,
  .sidebar.drawer.open {
    transition: none;
  }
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
/* no add-client / new-workspace / settings buttons while collapsed */
.sidebar.collapsed .new-ws,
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
