<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { Plus } from '@lucide/vue'
import type { Note } from '@/domain/notes'
import { isDefaultProject, isDefaultProjectId } from '@/domain/defaultProject'
import { useNotesStore } from '@/stores/notes'
import { useClientsStore } from '@/stores/clients'
import { useProjectsStore } from '@/stores/projects'
import { useWorkspacesStore } from '@/stores/workspaces'
import { useViewStore } from '@/stores/view'
import BaseButton from '@/components/ui/BaseButton.vue'
import NoteGrid from './NoteGrid.vue'
import NewNoteModal from './NewNoteModal.vue'

// The notes of what the tasks page shows, under its task groups: the selected
// project's, else the selected client's and its projects' (on its "No project"
// tab only its own); a page with neither shows none. At most six cards, newest
// first, then a way to all notes. With no notes it is only the button that
// makes one for this client or project.
const SHOWN = 6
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
  // the projects must be read before a client's notes can include its projects'
  Promise.all([
    notes.load(),
    clients.load(),
    projects.load(),
    projects.loadAll(),
    workspaces.load(),
  ]),
)

/** The project a tab or a loose project names; a client's "No project" is not one. */
const projectId = computed(() => {
  const id = view.selectedLooseProjectId ?? view.selectedProjectId
  return id !== 'all' && !isDefaultProjectId(id) ? id : null
})
const clientId = computed(() => (projectId.value ? null : view.selectedClientId))
/** A client's "No project" tab: only the client's own notes, those with no project. */
const clientOnly = computed(
  () =>
    !projectId.value &&
    !view.selectedLooseProjectId &&
    clientId.value !== null &&
    isDefaultProjectId(view.selectedProjectId),
)

const scoped = computed<Note[]>(() => {
  if (projectId.value) return notes.forProject(projectId.value)
  if (!clientId.value) return []
  const own = notes.forClient(clientId.value)
  return clientOnly.value ? own.filter((n) => n.projectId === null) : own
})
const shown = computed(() => scoped.value.slice(0, SHOWN))

function contextOf(note: Note): string {
  if (!note.projectId || projectId.value) return ''
  return projects.lookup.get(note.projectId)?.name ?? t('common.unnamedProject')
}

const creating = ref(false)
const clientOptions = computed(() => clients.items)
const projectOptions = computed(() =>
  projects.items.filter((p) => !p.archived && !isDefaultProject(p)),
)
const defaultWorkspaceId = computed(() => view.selectedWorkspaceId ?? workspaces.items[0]?.id ?? '')
function onCreated(id: string) {
  creating.value = false
  void router.push(`/notes/${id}`)
}
</script>

<template>
  <section
    v-if="projectId || clientId"
    class="notes-section"
    :aria-labelledby="shown.length ? 'notes-section-title' : undefined"
    data-test="notes-section"
  >
    <header v-if="shown.length" class="head">
      <h2 id="notes-section-title">{{ $t('notes.title') }}</h2>
      <RouterLink to="/notes" data-test="notes-section-all">{{ $t('notes.allNotes') }}</RouterLink>
    </header>
    <NoteGrid v-if="shown.length" :notes="shown" :context-of="contextOf" />
    <div>
      <BaseButton data-test="notes-section-new" @click="creating = true">
        <Plus :size="14" aria-hidden="true" />
        {{ $t('notes.new') }}
      </BaseButton>
    </div>

    <NewNoteModal
      v-if="creating"
      :clients="clientOptions"
      :projects="projectOptions"
      :default-workspace-id="defaultWorkspaceId"
      :preset-client-id="clientId ?? undefined"
      :preset-project-id="projectId ?? undefined"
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
.head {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: space-between;
  gap: var(--space-2);
}
.head h2 {
  margin: 0;
  font-size: 1.05rem;
}
</style>
