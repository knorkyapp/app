<script setup lang="ts">
import { ref } from 'vue'
import { useRouter } from 'vue-router'
import {
  DropdownMenuItem,
  DropdownMenuRoot,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from 'reka-ui'
import { Ellipsis } from '@lucide/vue'
import AppDropdownContent from '@/components/ui/AppDropdownContent.vue'
import ConfirmDialog from '@/components/ConfirmDialog.vue'
import NewNoteModal from '@/components/notes/NewNoteModal.vue'
import type { Project } from '@/domain/types'
import { useClientsStore } from '@/stores/clients'
import { useProjectsStore } from '@/stores/projects'
import { useViewStore } from '@/stores/view'
import { useWorkspacesStore } from '@/stores/workspaces'
import { ALL_SCOPE, scopeToQuery } from '@/utils/reportScope'

// What can be done with one project, right of its heading on the tasks page
// (or of its name, for a project without a client). Editing and a new task
// are the page's own dialogs; a note, the reports and archiving are done here.
const props = defineProps<{ project: Project }>()
const emit = defineEmits<{ edit: [project: Project]; 'add-task': [projectId: string] }>()
const router = useRouter()
const clients = useClientsStore()
const projects = useProjectsStore()
const workspaces = useWorkspacesStore()
const view = useViewStore()
const asking = ref(false)
const writingNote = ref(false)

function openReports() {
  const scope = { ...ALL_SCOPE, clientId: props.project.clientId, projectId: props.project.id }
  void router.push({ path: '/reports', query: scopeToQuery(scope) })
}
function onNoteCreated(id: string) {
  writingNote.value = false
  void router.push(`/notes/${id}`)
}
// an archived project must not stay selected, or the page would list
// nothing under a project it no longer shows
async function archive() {
  const id = props.project.id
  try {
    await projects.archive(id)
    if (view.selectedLooseProjectId === id) view.selectLooseProject(null)
    if (view.selectedProjectId === id) view.selectProject('all')
  } finally {
    // closed with the project gone: the dialog's focus return then falls
    // back to the list, not to this button the archive just removed
    asking.value = false
  }
}
</script>

<template>
  <DropdownMenuRoot>
    <DropdownMenuTrigger
      class="more-btn"
      :data-test="`project-menu-${project.id}`"
      :title="$t('project.actionsFor', { name: project.name })"
      :aria-label="$t('project.actionsFor', { name: project.name })"
    >
      <Ellipsis :size="16" aria-hidden="true" />
    </DropdownMenuTrigger>
    <AppDropdownContent align="start" data-test="project-menu-list">
      <DropdownMenuItem
        class="app-menu-item"
        data-test="project-menu-rename"
        @select="emit('edit', project)"
      >
        {{ $t('project.rename') }}
      </DropdownMenuItem>
      <DropdownMenuItem
        class="app-menu-item"
        data-test="project-menu-settings"
        @select="router.push(`/project/${project.id}/edit`)"
      >
        {{ $t('project.settings') }}
      </DropdownMenuItem>
      <DropdownMenuItem
        class="app-menu-item"
        data-test="project-menu-new-task"
        @select="emit('add-task', project.id)"
      >
        {{ $t('task.new') }}
      </DropdownMenuItem>
      <DropdownMenuItem
        class="app-menu-item"
        data-test="project-menu-new-note"
        @select="writingNote = true"
      >
        {{ $t('notes.new') }}
      </DropdownMenuItem>
      <DropdownMenuItem
        class="app-menu-item"
        data-test="project-menu-reports"
        @select="openReports"
      >
        {{ $t('nav.reports') }}
      </DropdownMenuItem>
      <DropdownMenuSeparator class="app-menu-sep" />
      <DropdownMenuItem
        class="app-menu-item danger"
        data-test="project-menu-archive"
        @select="asking = true"
      >
        {{ $t('common.archive') }}
      </DropdownMenuItem>
    </AppDropdownContent>
  </DropdownMenuRoot>
  <ConfirmDialog
    v-if="asking"
    danger
    :title="$t('project.archiveConfirmTitle', { name: project.name })"
    :message="$t('project.archiveHint')"
    :confirm-label="$t('common.archive')"
    @confirm="archive"
    @cancel="asking = false"
  />
  <NewNoteModal
    v-if="writingNote"
    :clients="clients.items"
    :projects="projects.items"
    :workspaces="workspaces.items"
    :preset-workspace-id="project.workspaceId ?? undefined"
    :preset-client-id="project.clientId ?? undefined"
    :preset-project-id="project.id"
    @created="onNoteCreated"
    @close="writingNote = false"
  />
</template>

<style scoped src="./more-menu.css"></style>
