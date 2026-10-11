<script setup lang="ts">
import { ChevronRight } from '@lucide/vue'
import { useViewStore } from '@/stores/view'
import { useSidebarNavigation } from '@/composables/useSidebarNavigation'
import { useDataLoading } from '@/composables/useDataLoading'
import type { SidebarTree } from '@/composables/useSidebarTree'
import type { Workspace } from '@/domain/types'
import { entityGlyph } from '@/utils/glyph'
import WorkspaceMenu from '@/components/WorkspaceMenu.vue'
import SidebarSavedViews from '@/components/SidebarSavedViews.vue'
import SidebarEntityRow from './SidebarEntityRow.vue'
import LoadingHint from '@/components/LoadingHint.vue'

// One workspace in the sidebar: its head (select, fold, drag, menu) and, while
// unfolded, its clients, loose projects and saved views.
defineProps<{ workspace: Workspace; tree: SidebarTree }>()
const emit = defineEmits<{ 'add-project': [] }>()

const view = useViewStore()
const nav = useSidebarNavigation()
const loading = useDataLoading()
</script>

<template>
  <div class="ws-section">
    <div
      class="section-head ws-head"
      :class="{
        dragging: tree.draggingWorkspaceId.value === workspace.id,
        'drag-over': tree.dragOverWorkspaceId.value === workspace.id,
      }"
      :data-test="`workspace-link-${workspace.id}`"
      draggable="true"
      role="button"
      tabindex="0"
      @click="nav.pickWorkspace(workspace.id)"
      @keydown.enter.prevent="nav.pickWorkspace(workspace.id)"
      @keydown.space.prevent="nav.pickWorkspace(workspace.id)"
      @dragstart="tree.onWorkspaceDragStart($event, workspace)"
      @dragover.prevent="tree.onWorkspaceDragOver($event, workspace)"
      @drop.prevent="tree.onWorkspaceDrop(workspace)"
      @dragend="tree.onWorkspaceDragEnd"
    >
      <div class="ws-main">
        <span class="ws-label">
          <span class="label ws-name">{{ workspace.name }}</span>
          <button
            class="ws-toggle"
            :aria-expanded="!tree.isCollapsed(workspace.id)"
            :title="workspace.name"
            :data-test="`workspace-toggle-${workspace.id}`"
            @click.stop="tree.toggleCollapsed(workspace.id)"
          >
            <ChevronRight
              class="chevron"
              :class="{ open: !tree.isCollapsed(workspace.id) }"
              :size="14"
            />
          </button>
        </span>
      </div>
      <div class="ws-actions">
        <WorkspaceMenu
          :workspace-id="workspace.id"
          @add-project="emit('add-project')"
          @add-client="nav.addClientTo(workspace.id)"
        />
      </div>
    </div>
    <div v-if="!tree.isCollapsed(workspace.id)" class="clients">
      <SidebarEntityRow
        v-for="c in tree.clientsIn(workspace.id)"
        :key="c.id"
        :name="c.name"
        :color="c.color"
        :glyph="entityGlyph(c.name, c.icon)"
        :active="view.selectedClientId === c.id"
        :archived="c.archived"
        :dragging="tree.draggingClientId.value === c.id"
        :drag-over="tree.dragOverClientId.value === c.id"
        draggable
        link-test="client-link"
        :settings-to="`/client/${c.id}/edit`"
        :settings-label="$t('client.settings')"
        :settings-test="`client-settings-${c.id}`"
        @pick="nav.pickClient(c.id)"
        @dragstart="tree.onClientDragStart($event, c)"
        @dragover="tree.onClientDragOver($event, c)"
        @drop="tree.onClientDrop(c)"
        @dragend="tree.onClientDragEnd"
      />
      <!-- a project without a client is something too: no hint above it -->
      <template
        v-if="
          tree.clientsIn(workspace.id).length === 0 &&
          tree.looseProjectsIn(workspace.id).length === 0
        "
      >
        <LoadingHint v-if="loading.clients.value" class="empty-hint label" />
        <p v-else class="muted empty-hint label">
          {{ $t('workspace.emptyClients') }}
        </p>
      </template>
      <SidebarEntityRow
        v-for="p in tree.looseProjectsIn(workspace.id)"
        :key="p.id"
        class="loose-project"
        :name="p.name"
        :color="p.color"
        :glyph="entityGlyph(p.name)"
        :active="view.selectedLooseProjectId === p.id"
        :link-test="`loose-project-link-${workspace.id}`"
        :settings-to="`/project/${p.id}/edit`"
        :settings-label="$t('project.settings')"
        :settings-test="`project-settings-${p.id}`"
        @pick="nav.pickLooseProject(p.id)"
      />
      <SidebarSavedViews :workspace-id="workspace.id" />
    </div>
  </div>
</template>

<style scoped>
.ws-section {
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
}
.ws-head {
  cursor: pointer;
  border-radius: var(--radius-sm);
  padding: 2px 4px;
  margin-left: -4px;
}
.ws-head:hover {
  background: var(--surface-hover);
}
.ws-head.dragging {
  opacity: 0.5;
}
.ws-head.drag-over {
  border-top: 2px solid var(--primary);
}
.ws-main {
  display: flex;
  align-items: center;
  gap: 2px;
  min-width: 0;
  overflow: hidden;
}
.ws-label {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  margin-top: 0;
  min-width: 0;
  overflow: hidden;
}
.ws-toggle {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
  flex: 0 0 auto;
  padding: 0;
  border: none;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
}
.ws-toggle .chevron {
  transition: transform 0.12s ease;
}
.ws-toggle .chevron.open {
  transform: rotate(90deg);
}
.ws-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  text-transform: none;
}
.ws-actions {
  display: flex;
  align-items: center;
  gap: 2px;
  flex: 0 0 auto;
  opacity: 0;
  transition: opacity 0.12s ease;
}
.ws-head:hover .ws-actions,
.ws-section:hover .ws-actions,
.ws-head:focus-within .ws-actions {
  opacity: 1;
}
.clients {
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.empty-hint {
  font-size: 0.8rem;
  padding: var(--space-2) var(--space-3);
  margin: 0;
}
</style>
