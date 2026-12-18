<script setup lang="ts">
import { onMounted } from 'vue'
import { createLogger } from '@/utils/log'
import { useI18n } from 'vue-i18n'
import type { Note } from '@/domain/notes'
import { defaultProjectId } from '@/domain/defaultProject'
import { useClientsStore } from '@/stores/clients'
import { useProjectsStore } from '@/stores/projects'
import { useWorkspacesStore } from '@/stores/workspaces'
import { useCreateTask, type NewTaskPayload } from '@/composables/useCreateTask'
import { announce } from '@/a11y/announcer'
import TaskModal from '@/components/TaskModal.vue'

// The new-task dialog of "To-do from this line": the line is its title, the
// type a to-do, and the place the note's own. The task remembers the note it
// came from. Nothing else of the note is handed to the task.
const props = defineProps<{ note: Note; title: string }>()
const emit = defineEmits<{ close: [] }>()

const { t } = useI18n()
const clients = useClientsStore()
const projects = useProjectsStore()
const workspaces = useWorkspacesStore()
const { createTask } = useCreateTask(() => emit('close'))

const log = createLogger('notes')
onMounted(async () => {
  try {
    await Promise.all([clients.load(), projects.load(), workspaces.load()])
  } catch (e) {
    log.warn('the to-do dialog could not read its choices', e)
  }
})

/** A note of a client alone puts its to-do among that client's tasks without a project. */
const presetProject =
  props.note.projectId ?? (props.note.clientId ? defaultProjectId(props.note.clientId) : '')

async function onCreate(payload: NewTaskPayload): Promise<void> {
  const noteId = props.note.id
  if (!(await createTask({ ...payload, noteId }))) return // the toast said why; keep the dialog
  announce(t('notes.todoCreated', { title: payload.title }))
  emit('close')
}
</script>

<template>
  <TaskModal
    :clients="clients.items"
    :projects="projects.items"
    :workspaces="workspaces.items"
    :preset-workspace-id="note.workspaceId"
    :preset-client-id="note.clientId ?? undefined"
    :preset-project-id="presetProject || undefined"
    :preset-title="title"
    preset-type="todo"
    hide-create-more
    @create="onCreate"
    @close="emit('close')"
  />
</template>
