<script setup lang="ts">
import { useId, useTemplateRef } from 'vue'
import { DialogTitle } from 'reka-ui'
import type { Client, Project } from '@/domain/types'
import { NOTE_TITLE_MAX } from '@/domain/notes'
import { useNewNoteForm } from '@/composables/useNewNoteForm'
import AppDialog from '@/components/ui/AppDialog.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import NoteTypeControl from './NoteTypeControl.vue'
import NotePasswordFields from './NotePasswordFields.vue'

// The new-note dialog: type, title, client or project, date, and for an
// encrypted note its password twice. It makes the note and says its id.
const props = defineProps<{
  clients: Client[]
  projects: Project[]
  /** The workspace of a note that hangs on neither a client nor a project. */
  defaultWorkspaceId: string
  /** Where the dialog starts: the client or the project the note is for. */
  presetClientId?: string
  presetProjectId?: string
}>()
const emit = defineEmits<{ created: [id: string]; close: [] }>()

const noWorkspaceId = useId()
const titleEl = useTemplateRef<HTMLInputElement>('titleEl')
// The fields are the form's own refs, so the template (and the phone audit)
// reach them by name.
const {
  canEncrypt,
  type,
  title,
  noteDate,
  clientId,
  projectId,
  password,
  repeat,
  busy,
  failed,
  projectClientName,
  canCreate,
  submit,
} = useNewNoteForm(props, (id) => emit('created', id))
</script>

<template>
  <AppDialog
    max-width="440px"
    :initial-focus="() => titleEl"
    data-test="new-note-modal"
    @close="emit('close')"
  >
    <DialogTitle as="h2">{{ $t('notes.new') }}</DialogTitle>
    <form class="stack" @submit.prevent="submit()">
      <NoteTypeControl v-model="type" name="note-type" :encrypted-disabled="!canEncrypt" />
      <p class="hint">{{ $t('notes.typeFixed') }}</p>

      <label class="field">
        <span class="lbl">{{ $t('notes.noteTitle') }}</span>
        <input
          ref="titleEl"
          v-model="title"
          type="text"
          name="note-title"
          autocomplete="off"
          :maxlength="NOTE_TITLE_MAX"
          data-test="note-title"
        />
        <span v-if="type === 'encrypted'" class="hint">
          {{ $t('notes.titleReadable') }}
        </span>
      </label>

      <label class="field">
        <span class="lbl">{{ $t('notes.client') }}</span>
        <select v-model="clientId" name="note-client" autocomplete="off" data-test="note-client">
          <option value="">{{ $t('notes.noClient') }}</option>
          <option v-for="c in clients" :key="c.id" :value="c.id">{{ c.name }}</option>
        </select>
      </label>
      <label class="field">
        <span class="lbl">{{ $t('notes.project') }}</span>
        <select v-model="projectId" name="note-project" autocomplete="off" data-test="note-project">
          <option value="">{{ $t('notes.noProject') }}</option>
          <option v-for="p in projects" :key="p.id" :value="p.id">{{ p.name }}</option>
        </select>
        <span v-if="projectClientName" class="hint" data-test="note-project-client">
          {{ $t('notes.projectClient', { client: projectClientName }) }}
        </span>
      </label>
      <label class="field">
        <span class="lbl">{{ $t('notes.noteDate') }}</span>
        <input
          v-model="noteDate"
          type="date"
          name="note-date"
          autocomplete="off"
          required
          data-test="note-date"
        />
      </label>

      <NotePasswordFields v-if="type === 'encrypted'" v-model="password" v-model:repeat="repeat" />

      <p
        v-if="defaultWorkspaceId === ''"
        :id="noWorkspaceId"
        class="hint"
        data-test="note-no-workspace"
      >
        {{ $t('notes.noWorkspace') }}
      </p>
      <p v-if="failed" class="error" role="alert" data-test="note-error">
        {{ $t('notes.createFailed') }}
      </p>
      <div class="choices">
        <BaseButton
          variant="primary"
          type="submit"
          :disabled="!canCreate"
          :aria-busy="busy"
          :aria-describedby="defaultWorkspaceId === '' ? noWorkspaceId : undefined"
          data-test="note-create"
        >
          {{ busy ? $t('notes.creating') : $t('common.create') }}
        </BaseButton>
        <BaseButton data-test="note-cancel" @click="emit('close')">
          {{ $t('common.cancel') }}
        </BaseButton>
      </div>
    </form>
  </AppDialog>
</template>

<style scoped>
.field {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
}
.lbl {
  font-size: 0.85rem;
  color: var(--text-muted);
}
.field input,
.field select {
  width: 100%;
}
.hint {
  margin: 0;
  font-size: 0.8rem;
  color: var(--text-muted);
}
.error {
  margin: 0;
  font-size: 0.85rem;
  color: var(--danger);
}
.choices {
  display: flex;
  gap: var(--space-2);
}
</style>
