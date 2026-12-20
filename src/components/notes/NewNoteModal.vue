<script setup lang="ts">
import { useId, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { X } from '@lucide/vue'
import type { Client, Project, Workspace } from '@/domain/types'
import { NOTE_TITLE_MAX } from '@/domain/notes'
import { useTaskScopePicker } from '@/composables/useTaskScopePicker'
import { noteTargetOf, useNewNoteForm } from '@/composables/useNewNoteForm'
import { formatBindingText } from '@/keymap/format'
import { isMacPlatform } from '@/keymap/stroke'
import AppDialog from '@/components/ui/AppDialog.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import SelectPill from '@/components/SelectPill.vue'
import NoteTypeControl from './NoteTypeControl.vue'
import NotePasswordFields from './NotePasswordFields.vue'

// The new-note dialog, built as the new-task one: the workspace › client ›
// project pills on top, then the title and the text, and at the bottom the
// type (normal or encrypted, fixed once made) beside Create. An encrypted note
// asks for its password twice above the footer. It makes the note and says its id.
// On a phone it fills the screen: the text takes all the room the rest leaves.
const props = defineProps<{
  clients: Client[]
  projects: Project[]
  workspaces: Workspace[]
  /** Where the dialog starts: the workspace, client or project the note is for. */
  presetWorkspaceId?: string
  presetClientId?: string
  presetProjectId?: string
}>()
const emit = defineEmits<{ created: [id: string]; close: [] }>()
const { t } = useI18n()

const noWorkspaceId = useId()
const titleEl = useTemplateRef<HTMLInputElement>('titleEl')
const textEl = useTemplateRef<HTMLTextAreaElement>('textEl')

const {
  clientHidden,
  workspaceId,
  workspaceOptions,
  clientId,
  clientOptions,
  projectId,
  projectOptions,
  creating,
  newName,
  onClientPick,
  onProjectPick,
  cancelCreating,
  confirmCreateClient,
  confirmCreateProject,
} = useTaskScopePicker(props, () => titleEl.value?.focus())

// One name field serves both drafts: only one is open at a time.
function confirmNewName() {
  if (creating.value === 'client') void confirmCreateClient()
  else void confirmCreateProject()
}
function cancelNewName() {
  if (creating.value) cancelCreating(creating.value)
}

// The fields are the form's own refs, so the template (and the phone audit)
// reach them by name.
const {
  canEncrypt,
  type,
  title,
  text,
  password,
  repeat,
  busy,
  failed,
  hasWorkspace,
  canCreate,
  submit,
} = useNewNoteForm(
  () => noteTargetOf(workspaceId.value, clientId.value, projectId.value),
  (id) => emit('created', id),
)

// Enter in the title goes on to the text; Ctrl+Enter (⌘ on a Mac) creates from either.
const isMac = isMacPlatform()
const createKeys = isMac ? formatBindingText('mod-enter', true) : t('notes.createKeys')
function onKeydown(e: KeyboardEvent, inTitle: boolean) {
  if (e.key !== 'Enter' || e.isComposing) return
  if (e.ctrlKey || e.metaKey) {
    e.preventDefault()
    void submit()
  } else if (inTitle) {
    e.preventDefault()
    textEl.value?.focus()
  }
}
</script>

<template>
  <AppDialog
    bare
    blur
    placement="top"
    full-on-phone
    :hidden-title="$t('notes.new')"
    :initial-focus="() => titleEl"
    data-test="new-note-modal"
    @close="emit('close')"
  >
    <form class="dialog" @submit.prevent="submit()">
      <div class="head">
        <div class="meta">
          <SelectPill
            v-model="workspaceId"
            :options="workspaceOptions"
            :placeholder="$t('task.workspace')"
            testid="note-workspace"
          />
          <SelectPill
            v-if="!clientHidden && creating !== 'client'"
            :model-value="clientId"
            :options="clientOptions"
            :placeholder="$t('task.client')"
            testid="note-client"
            @update:model-value="onClientPick"
          />
          <input
            v-if="creating"
            ref="newNameEl"
            v-model="newName"
            class="new-name-input"
            name="note-new-place"
            autocomplete="off"
            data-test="note-new-name"
            :placeholder="$t('task.newNamePlaceholder')"
            @keydown.enter.prevent="confirmNewName"
            @keydown.escape.stop.prevent="cancelNewName"
            @blur="newName.trim() === '' && cancelNewName()"
          />
          <SelectPill
            v-if="creating !== 'project'"
            :model-value="projectId"
            :options="projectOptions"
            :placeholder="$t('task.project')"
            testid="note-project"
            @update:model-value="onProjectPick"
          />
        </div>
        <BaseButton
          variant="ghost"
          size="sm"
          icon
          class="close"
          data-test="note-cancel"
          :title="$t('common.close')"
          :aria-label="$t('common.close')"
          @click="emit('close')"
        >
          <X :size="16" />
        </BaseButton>
      </div>

      <input
        ref="titleEl"
        v-model="title"
        class="title"
        type="text"
        name="note-title"
        autocomplete="off"
        :maxlength="NOTE_TITLE_MAX"
        :placeholder="$t('notes.titlePlaceholder')"
        :aria-label="$t('notes.noteTitle')"
        data-test="note-title"
        @keydown="onKeydown($event, true)"
      />
      <textarea
        ref="textEl"
        v-model="text"
        class="text"
        name="note-text"
        autocomplete="off"
        rows="6"
        :placeholder="$t('notes.textPlaceholder')"
        :aria-label="$t('notes.textLabel')"
        data-test="note-text"
        @keydown="onKeydown($event, false)"
      />

      <template v-if="type === 'encrypted'">
        <p class="hint">{{ $t('notes.titleReadable') }}</p>
        <NotePasswordFields v-model="password" v-model:repeat="repeat" />
      </template>
      <p v-if="!hasWorkspace" :id="noWorkspaceId" class="hint" data-test="note-no-workspace">
        {{ $t('notes.noWorkspace') }}
      </p>
      <p v-if="failed" class="error" role="alert" data-test="note-error">
        {{ $t('notes.createFailed') }}
      </p>

      <div class="footer">
        <div class="kind">
          <NoteTypeControl
            v-model="type"
            name="note-type"
            subtle
            :encrypted-disabled="!canEncrypt"
          />
          <span class="fixed">{{ $t('notes.typeFixed') }}</span>
        </div>
        <span class="hint keys">{{ $t('notes.createHint', { keys: createKeys }) }}</span>
        <BaseButton
          variant="primary"
          type="submit"
          class="create"
          :disabled="!canCreate"
          :aria-busy="busy"
          :aria-describedby="hasWorkspace ? undefined : noWorkspaceId"
          data-test="note-create"
        >
          {{ busy ? $t('notes.creating') : $t('common.create') }}
        </BaseButton>
      </div>
    </form>
  </AppDialog>
</template>

<style scoped>
.dialog {
  position: relative;
  width: min(92vw, 600px);
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
  padding: var(--space-6);
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 14px;
  box-shadow: 0 24px 60px rgba(10, 14, 25, 0.4);
}
.head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
}
/* the pills stay on one line and truncate, as in the new-task dialog */
.meta {
  display: flex;
  flex-wrap: nowrap;
  align-items: center;
  gap: var(--space-2);
  flex: 1 1 auto;
  min-width: 0;
}
.meta > * {
  flex: 0 1 auto;
  min-width: 4.5rem;
}
.new-name-input {
  width: 120px;
  max-width: 100%;
  padding: var(--space-1) var(--space-2);
  border: 1px solid var(--primary);
  border-radius: 999px;
  background: var(--surface);
  color: var(--text);
  font: inherit;
  font-size: 0.78rem;
  outline: none;
  box-shadow: 0 0 0 3px var(--primary-soft);
}
.title,
.text {
  width: 100%;
  padding: 0;
  border: none;
  outline: none;
  background: transparent;
  color: var(--text);
  font: inherit;
}
.title {
  font-size: 1.1rem;
  font-weight: 600;
}
.text {
  min-height: 8rem;
  resize: vertical;
  line-height: 1.5;
}
.title::placeholder,
.text::placeholder {
  color: var(--text-muted);
  font-weight: 400;
}
.footer {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
  padding-top: var(--space-3);
  border-top: 1px solid var(--border);
}
.kind {
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.fixed,
.hint {
  margin: 0;
  font-size: 0.78rem;
  color: var(--text-muted);
}
.keys {
  flex: 1 1 auto;
  text-align: right;
}
.error {
  margin: 0;
  font-size: 0.85rem;
  color: var(--danger);
}
.create:disabled {
  opacity: 0.45;
  cursor: default;
}
@media (max-width: 640px) {
  .head {
    align-items: flex-start;
  }
  .meta {
    flex-wrap: wrap;
  }
  .meta > * {
    max-width: 100%;
  }
  .new-name-input,
  .title,
  .text {
    font-size: 16px; /* under 16px, iOS zooms the page into the field */
  }
  /* the whole screen: no box, the text grows, the footer sits at the bottom */
  .dialog {
    flex: 1 1 auto;
    width: 100%;
    min-height: 0;
    padding: var(--space-4);
    padding-top: max(var(--space-4), env(safe-area-inset-top));
    padding-bottom: max(var(--space-4), env(safe-area-inset-bottom));
    border: none;
    border-radius: 0;
    box-shadow: none;
    overflow-y: auto;
  }
  .text {
    flex: 1 1 auto;
    min-height: 6rem;
    resize: none;
  }
}
/* a touch screen has no Ctrl+Enter to hint at */
@media (hover: none) and (pointer: coarse) {
  .keys {
    display: none;
  }
}
</style>
