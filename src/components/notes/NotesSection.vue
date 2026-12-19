<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { Plus } from '@lucide/vue'
import type { Note } from '@/domain/notes'
import { defaultProjectId, isDefaultProjectId } from '@/domain/defaultProject'
import { useNotesStore } from '@/stores/notes'
import { useClientsStore } from '@/stores/clients'
import { useProjectsStore } from '@/stores/projects'
import { useWorkspacesStore } from '@/stores/workspaces'
import { useViewStore } from '@/stores/view'
import BaseButton from '@/components/ui/BaseButton.vue'
import NoteGrid from './NoteGrid.vue'
import NewNoteModal from './NewNoteModal.vue'

// The tasks page's notes side: every note of the client the sidebar has open,
// its projects' too (each card names its project), or of the project without a
// client that is open; newest first. A project pill narrows a client's notes to
// that project's ("No project": the client's own). "New note" makes one there.
const router = useRouter()
const { t } = useI18n()
const notes = useNotesStore()
const clients = useClientsStore()
const projects = useProjectsStore()
const workspaces = useWorkspacesStore()
const view = useViewStore()

// `projects.load` fills the choice in the new-note dialog (open projects),
// `loadAll` the lookup a client's notes need (every project, archived too).
onMounted(() =>
  Promise.all([
    notes.load(),
    clients.load(),
    projects.load(),
    projects.loadAll(),
    workspaces.load(),
  ]),
)

const projectId = computed(() => view.selectedLooseProjectId)
const clientId = computed(() => (projectId.value ? null : view.selectedClientId))
/** The project pill picked on a client's page, or null for every project. */
const pickedId = computed(() =>
  clientId.value && view.selectedProjectId !== 'all' ? view.selectedProjectId : null,
)
function inPicked(note: Note): boolean {
  const id = pickedId.value
  if (!id) return true
  if (note.projectId === id) return true
  // the client's own notes: in its no-project project, or in none at all
  return isDefaultProjectId(id) && note.projectId === null
}
const scoped = computed<Note[]>(() => {
  if (projectId.value) return notes.forProject(projectId.value)
  return clientId.value ? notes.forClient(clientId.value).filter(inPicked) : []
})
function contextOf(note: Note): string {
  if (!note.projectId || projectId.value || pickedId.value) return ''
  if (isDefaultProjectId(note.projectId)) return '' // the client's own note
  return projects.lookup.get(note.projectId)?.name ?? t('common.unnamedProject')
}

const creating = ref(false)
/** A note made on a client's page is the client's own until a project is picked. */
const presetProjectId = computed(
  () =>
    projectId.value ??
    pickedId.value ??
    (clientId.value ? defaultProjectId(clientId.value) : undefined),
)
function onCreated(id: string) {
  creating.value = false
  void router.push(`/notes/${id}`)
}
</script>

<template>
  <section class="notes-section" :aria-label="$t('notes.title')" data-test="notes-section">
    <div class="actions">
      <BaseButton variant="primary" data-test="notes-section-new" @click="creating = true">
        <Plus :size="14" aria-hidden="true" />
        {{ $t('notes.new') }}
      </BaseButton>
    </div>
    <NoteGrid v-if="scoped.length" :notes="scoped" :context-of="contextOf" />
    <p v-else-if="notes.loaded" class="card muted" data-test="notes-section-empty">
      {{ $t('notes.empty') }}
    </p>
    <NewNoteModal
      v-if="creating"
      :clients="clients.items"
      :projects="projects.items"
      :workspaces="workspaces.items"
      :preset-workspace-id="view.selectedWorkspaceId ?? undefined"
      :preset-client-id="clientId ?? undefined"
      :preset-project-id="presetProjectId"
      @created="onCreated"
      @close="creating = false"
    />
  </section>
</template>

<style scoped>
.notes-section {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}
.actions {
  display: flex;
  justify-content: flex-end;
}
</style>
