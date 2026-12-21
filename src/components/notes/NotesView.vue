<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { Plus, Search } from '@lucide/vue'
import { useNotesPage } from '@/composables/useNotesPage'
import { noteRoute } from '@/notes/noteRoute'
import { useNotesStore } from '@/stores/notes'
import { useUiStore } from '@/stores/ui'
import { useClientsStore } from '@/stores/clients'
import { useProjectsStore } from '@/stores/projects'
import { useWorkspacesStore } from '@/stores/workspaces'
import { useViewStore } from '@/stores/view'
import BaseButton from '@/components/ui/BaseButton.vue'
import SelectPill, { type PillOption } from '@/components/SelectPill.vue'
import NoteGrid from '@/components/notes/NoteGrid.vue'
import NewNoteModal from '@/components/notes/NewNoteModal.vue'

// The notes of the workspace the sidebar has selected, with a search, a
// filter by client or project and "New note". Shown in the side panel and on
// its full page, so it owns no page chrome. A made note opens at once, the
// panel staying open beside it. The panel opened over a client's or a
// project's page shows that one's notes only, without the filters.
const props = defineProps<{
  /** In the side panel: its own new-note dialog, so the page's never opens twice. */
  panel?: boolean
}>()

const { t } = useI18n()
const router = useRouter()
const route = useRoute()
const view = useViewStore()
const ui = useUiStore()
const notes = useNotesStore()
// on the notes page its filters are in the address; the panel keeps its own
const page = useNotesPage({ inAddress: !props.panel })
// the new-note dialog chooses among them as the new-task one does
const clients = useClientsStore()
const projects = useProjectsStore()
const workspaces = useWorkspacesStore()

// The tasks page (`/`) of the client or project the sidebar has open.
const fixedPlace = computed(() => {
  if (!props.panel || route.path !== '/') return null
  if (view.selectedLooseProjectId) {
    const id = view.selectedLooseProjectId
    return { clientId: '', projectId: id, name: projects.lookup.get(id)?.name ?? '' }
  }
  if (view.selectedClientId) {
    const id = view.selectedClientId
    return { clientId: id, projectId: '', name: clients.lookup.get(id)?.name ?? '' }
  }
  return null
})
// set again after a change of workspace, which clears the filters first
watch(
  () =>
    [
      fixedPlace.value?.clientId ?? '',
      fixedPlace.value?.projectId ?? '',
      view.selectedWorkspaceId ?? '',
    ] as const,
  ([clientId, projectId]) => {
    if (!props.panel) return // the page's filters are in its address
    page.clientId.value = clientId
    page.projectId.value = projectId
  },
  { immediate: true },
)

// The filters pick as the new-task dialog does: "All" first, then each one
// in its colour.
const clientFilter = computed<PillOption[]>(() => [
  { id: '', label: t('notes.allClients') },
  ...page.clientOptions.value.map((c) => ({ id: c.id, label: c.name, color: c.color })),
])
const projectFilter = computed<PillOption[]>(() => [
  { id: '', label: t('notes.allProjects') },
  ...page.projectOptions.value.map((p) => ({ id: p.id, label: p.name, color: p.color })),
])

// The page's dialog follows the store, which the "New note" command opens.
const panelNewOpen = ref(false)
const newOpen = computed(() => (props.panel ? panelNewOpen.value : ui.newNoteOpen))
function openNew(): void {
  if (props.panel) panelNewOpen.value = true
  else ui.openNewNote()
}
function closeNew(): void {
  if (props.panel) panelNewOpen.value = false
  else ui.closeNewNote()
}

function onCreated(id: string): void {
  closeNew()
  void router.push(noteRoute(id, router.currentRoute.value.query.panel))
}
// leaving with the dialog open must not open it again on return
onBeforeUnmount(() => {
  if (!props.panel) ui.closeNewNote()
})
</script>

<template>
  <div class="notes-view stack" :class="{ 'in-panel': panel }" data-test="notes-view">
    <div class="tools">
      <label class="search">
        <Search :size="16" class="search-icon" aria-hidden="true" />
        <span class="sr-only">{{ $t('notes.search') }}</span>
        <input
          v-model="page.query.value"
          type="search"
          name="notes-search"
          autocomplete="off"
          :placeholder="$t('notes.searchPlaceholder')"
          data-test="notes-search"
        />
      </label>
    </div>
    <div class="filters">
      <p v-if="fixedPlace" class="place" data-test="notes-place">
        {{ $t('notes.shownFor', { place: fixedPlace.name }) }}
      </p>
      <template v-else>
        <SelectPill
          v-model="page.clientId.value"
          :options="clientFilter"
          :label="$t('notes.filterClient')"
          testid="notes-filter-client"
        />
        <SelectPill
          v-model="page.projectId.value"
          :options="projectFilter"
          :label="$t('notes.filterProject')"
          testid="notes-filter-project"
        />
      </template>
      <BaseButton variant="primary" size="sm" class="new" data-test="notes-new" @click="openNew">
        <Plus :size="14" aria-hidden="true" />
        {{ $t('notes.new') }}
      </BaseButton>
    </div>

    <p v-if="notes.failed" class="status" role="alert" data-test="notes-failed">
      {{ $t('notes.loadFailed') }}
      <BaseButton size="sm" @click="notes.load()">{{ $t('notes.retry') }}</BaseButton>
    </p>
    <NoteGrid
      v-if="page.visible.value.length"
      :notes="page.visible.value"
      :context-of="page.contextOf"
    />
    <p
      v-else-if="notes.loaded && page.scoped.value.length"
      class="status"
      data-test="notes-no-matches"
    >
      {{ $t('notes.noMatches') }}
    </p>
    <div v-else-if="notes.loaded && !notes.failed" class="status" data-test="notes-empty">
      <p>{{ $t('notes.empty') }}</p>
      <BaseButton variant="primary" data-test="notes-empty-new" @click="openNew">
        {{ $t('notes.new') }}
      </BaseButton>
    </div>

    <NewNoteModal
      v-if="newOpen"
      :clients="clients.items"
      :projects="projects.items"
      :workspaces="workspaces.items"
      :preset-workspace-id="page.defaultWorkspaceId.value || undefined"
      :preset-client-id="page.clientId.value || undefined"
      :preset-project-id="page.projectId.value || undefined"
      @created="onCreated"
      @close="closeNew"
    />
  </div>
</template>

<style scoped>
/* the search on a row of its own, the filters and "New note" under it */
.tools,
.filters {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
}
.search {
  position: relative;
  display: flex;
  flex: 1 1 100%;
  min-width: 0;
}
.new {
  margin-left: auto;
}
.place {
  margin: 0;
  font-size: 0.85rem;
  color: var(--text-muted);
  overflow-wrap: anywhere;
}
.search-icon {
  position: absolute;
  top: 50%;
  left: 0.8rem;
  transform: translateY(-50%);
  color: var(--text-muted);
  pointer-events: none;
}
.search input {
  width: 100%;
  padding-left: 2.3rem;
  border-radius: 999px;
}
.status {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: var(--space-2);
  margin: 0;
  color: var(--text-muted);
}
.status p {
  margin: 0;
}
.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  border: 0;
}
</style>
