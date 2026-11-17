<script setup lang="ts">
import { computed } from 'vue'
import { ChevronRight, Plus } from '@lucide/vue'
import { useViewStore } from '@/stores/view'
import { useSidebarNavigation } from '@/composables/useSidebarNavigation'
import type { SidebarTree } from '@/composables/useSidebarTree'
import type { Workspace } from '@/domain/types'
import { entityGlyph } from '@/utils/glyph'
import WorkspaceMenu from '@/components/WorkspaceMenu.vue'
import SidebarSavedViews from '@/components/SidebarSavedViews.vue'
import SidebarEntityRow from './SidebarEntityRow.vue'
import BaseButton from '@/components/ui/BaseButton.vue'

// One workspace in the sidebar: its head (a click selects and folds it; drag,
// menu) and, while unfolded, its clients, loose projects and saved views.
const props = defineProps<{ workspace: Workspace; tree: SidebarTree }>()
const emit = defineEmits<{ 'add-project': [] }>()

const view = useViewStore()
const nav = useSidebarNavigation()
const position = computed(() =>
  props.tree.workspaces.value.findIndex((w) => w.id === props.workspace.id),
)

function pickAndFold(): void {
  nav.pickWorkspace(props.workspace.id)
  props.tree.toggleCollapsed(props.workspace.id)
}
</script>

<template>
  <div class="ws-section" :class="{ folded: tree.isCollapsed(workspace.id) }">
    <!-- eslint-disable-next-line vuejs-accessibility/no-static-element-interactions -- drag reorder is a mouse route; the workspace menu has Move up and Move down -->
    <div
      class="section-head ws-head"
      :class="{
        dragging: tree.draggingWorkspaceId.value === workspace.id,
        'drag-over': tree.dragOverWorkspaceId.value === workspace.id,
      }"
      draggable="true"
      @dragstart="tree.onWorkspaceDragStart($event, workspace)"
      @dragover.prevent="tree.onWorkspaceDragOver($event, workspace)"
      @drop.prevent="tree.onWorkspaceDrop(workspace)"
      @dragend="tree.onWorkspaceDragEnd"
    >
      <!-- a button of its own: the menu beside it is a button too, and one
           cannot sit inside the other. Enter and Space click it natively. -->
      <BaseButton
        variant="plain"
        class="ws-main"
        :data-test="`workspace-link-${workspace.id}`"
        :aria-expanded="!tree.isCollapsed(workspace.id)"
        @click="pickAndFold"
      >
        <span class="ws-label">
          <span class="label ws-name">{{ workspace.name }}</span>
          <!-- the whole head folds; the arrow only says which way -->
          <span class="ws-toggle" aria-hidden="true">
            <ChevronRight
              class="chevron"
              :class="{ open: !tree.isCollapsed(workspace.id) }"
              :size="14"
            />
          </span>
        </span>
      </BaseButton>
      <div class="ws-actions">
        <WorkspaceMenu
          :workspace-id="workspace.id"
          :can-move-up="position > 0"
          :can-move-down="position < tree.workspaces.value.length - 1"
          @move-up="tree.moveWorkspace(workspace.id, -1)"
          @move-down="tree.moveWorkspace(workspace.id, 1)"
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
        <div class="empty-hint label" :data-test="`workspace-empty-${workspace.id}`">
          <p class="muted empty-text">{{ $t('workspace.emptyClients') }}</p>
          <div class="empty-add">
            <BaseButton
              variant="plain"
              class="add-chip"
              :title="$t('workspace.newProject')"
              :data-test="`empty-add-project-${workspace.id}`"
              @click="emit('add-project')"
            >
              <Plus :size="12" />{{ $t('workspace.emptyAddProject') }}
            </BaseButton>
            <BaseButton
              variant="plain"
              class="add-chip"
              :title="$t('workspace.newClient')"
              :data-test="`empty-add-client-${workspace.id}`"
              @click="nav.addClientTo(workspace.id)"
            >
              <Plus :size="12" />{{ $t('workspace.emptyAddClient') }}
            </BaseButton>
          </div>
        </div>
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
  /* tight around the name: "Mein Arbeitsbereich" fits the default width */
  gap: var(--space-1);
  cursor: pointer;
  border-radius: var(--radius-sm);
  /* the menu at the right end brings its own room */
  padding: 2px 0 2px var(--row-inset);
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
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  /* a button that looks like the row it replaced */
  margin: 0;
  padding: 0;
  border: none;
  border-radius: 0;
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.ws-main:hover {
  background: transparent;
  filter: none;
}
.ws-label {
  display: flex;
  align-items: center;
  gap: var(--space-1);
  margin-top: 0;
  min-width: 0;
  overflow: hidden;
}
.ws-toggle {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 14px;
  height: 18px;
  flex: 0 0 auto;
  color: var(--text-muted);
  /* shown on hover, or while folded: then it is the only sign of what is inside */
  opacity: 0;
  transition: opacity 0.12s ease;
}
.ws-head:hover .ws-toggle,
.ws-main:focus-visible .ws-toggle,
.ws-section.folded .ws-toggle {
  opacity: 1;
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
.empty-text {
  margin: 0 0 var(--space-2);
}
.empty-add {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1);
}
.add-chip {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 2px var(--space-2);
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-muted);
  font: inherit;
  font-size: 0.75rem;
  cursor: pointer;
}
.add-chip:hover {
  background: var(--surface-hover);
  color: var(--text);
}
</style>
