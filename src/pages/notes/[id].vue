<script setup lang="ts">
import { computed, nextTick, onMounted, ref, useTemplateRef, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { useBreadcrumbs } from '@/composables/useBreadcrumbs'
import { useNotesStore } from '@/stores/notes'
import { useClientsStore } from '@/stores/clients'
import { useProjectsStore } from '@/stores/projects'
import { useWorkspacesStore } from '@/stores/workspaces'
import { isDefaultProject } from '@/domain/defaultProject'
import { useNoteCopy } from '@/composables/useNoteCopy'
import { useNoteSession } from '@/notes/useNoteSession'
import { announce } from '@/a11y/announcer'
import { createLogger } from '@/utils/log'
import ConfirmDialog from '@/components/ConfirmDialog.vue'
import MarkdownEditor from '@/components/MarkdownEditor.vue'
import ChangeNotePasswordModal from '@/components/notes/ChangeNotePasswordModal.vue'
import NoteMetaFields from '@/components/notes/NoteMetaFields.vue'
import NoteToolbar from '@/components/notes/NoteToolbar.vue'
import NoteColorMenu from '@/components/notes/NoteColorMenu.vue'
import NotePinButton from '@/components/notes/NotePinButton.vue'
import { noteTint } from '@/notes/noteTint'
import NoteTodoDialog from '@/components/notes/NoteTodoDialog.vue'
import NoteUnlockForm from '@/components/notes/NoteUnlockForm.vue'

// One note, laid out as a document: a bar with the way back and the note's
// actions, its title as the heading with its day and place under it, then its
// text in a column of a readable width. A normal note opens at once; an
// encrypted one asks for its password first, and while it is locked nothing
// on this page holds its text.
const route = useRoute('/notes/[id]')
const router = useRouter()
const { t } = useI18n()
const log = createLogger('notes')
const notes = useNotesStore()
const clients = useClientsStore()
const projects = useProjectsStore()
const workspaces = useWorkspacesStore()

const note = computed(() => notes.items.find((n) => n.id === route.params.id) ?? null)
const session = useNoteSession(note)
const text = session.text
const encrypted = computed(() => note.value?.type === 'encrypted')

onMounted(() =>
  Promise.all([
    notes.load(),
    clients.load(),
    projects.load(),
    workspaces.load(),
    workspaces.loadAll(),
  ]),
)

useBreadcrumbs(() => [
  { label: t('notes.title'), to: '/notes' },
  { label: note.value ? note.value.title || t('notes.untitled') : t('notes.title') },
])

// what the note hangs on stays on offer after it was archived
const clientOptions = computed(() => {
  const project = projects.items.find((p) => p.id === note.value?.projectId)
  const chosen = project ? project.clientId : note.value?.clientId
  return clients.items.filter((c) => !c.archived || c.id === chosen)
})
const workspaceOptions = computed(() => {
  const own = workspaces.lookup.get(note.value?.workspaceId ?? '')
  const listed = !own || workspaces.items.some((ws) => ws.id === own.id)
  return listed ? workspaces.items : [...workspaces.items, own]
})
const projectOptions = computed(() =>
  projects.items.filter(
    (p) => (!p.archived && !isDefaultProject(p)) || p.id === note.value?.projectId,
  ),
)

const { original, copy } = useNoteCopy(note, session)
const tint = computed(() => (note.value ? noteTint(note.value) : {}))

const unlockForm = useTemplateRef<InstanceType<typeof NoteUnlockForm>>('unlockForm')
const changing = ref(false)
const confirming = ref(false)
const failed = ref(false)
/** The title of the to-do being made from a line of the text; null while none is. */
const todoTitle = ref<string | null>(null)

async function lockNow(): Promise<void> {
  await session.lock()
  await nextTick()
  unlockForm.value?.focus()
}

// Another note in the same page (a link, the back gesture): nothing of the
// one before stays, neither its dialogs nor its messages.
watch(
  () => route.params.id,
  () => {
    changing.value = false
    confirming.value = false
    failed.value = false
    todoTitle.value = null
  },
)

const root = useTemplateRef<HTMLElement>('root')

// A dialog about an open note goes when the note locks; locking is announced;
// after a typed password the focus goes to the text, not to the page's body.
let openFor: string | undefined
watch(session.state, async (now, was) => {
  if (now === 'open') openFor = note.value?.id
  if (now !== 'open') {
    changing.value = false
    todoTitle.value = null
  }
  if (now === 'open' && was === 'unlocking') {
    await nextTick()
    root.value?.querySelector<HTMLElement>('[data-test="md-view"], [data-test="md-empty"]')?.focus()
  }
  if (was === 'open' && now === 'locked' && openFor === note.value?.id) {
    announce(t('notes.locked'))
  }
})

async function remove(): Promise<void> {
  confirming.value = false
  const id = note.value?.id
  if (!id) return
  failed.value = false
  try {
    await notes.remove(id)
    await router.replace('/notes')
  } catch (e) {
    log.error('could not delete a note', e)
    failed.value = true
  }
}
</script>

<template>
  <section ref="root" class="page note-page" :class="{ tinted: tint['--note-bg'] }" :style="tint">
    <div class="sheet">
      <template v-if="note">
        <h1 class="sr-only">{{ note.title || $t('notes.untitled') }}</h1>
        <NoteToolbar
          :key="`bar-${note.id}`"
          :open="session.state.value === 'open'"
          :encrypted="encrypted"
          :saving="session.saving.value"
          :unsaved="session.unsaved.value"
          :save-failed="session.saveFailed.value"
          @lock="lockNow()"
          @change-password="changing = true"
          @remove="confirming = true"
        >
          <NotePinButton :note="note" />
          <NoteColorMenu :note="note" />
        </NoteToolbar>
        <p v-if="note.conflictOf" class="callout" data-test="note-conflict">
          <i18n-t keypath="notes.secondVersionOf" tag="span">
            <template #title>
              <RouterLink v-if="original" :to="`/notes/${original.id}`" data-test="note-original">
                {{ original.title || $t('notes.untitled') }}
              </RouterLink>
              <template v-else>{{ note.title || $t('notes.untitled') }}</template>
            </template>
          </i18n-t>
        </p>

        <NoteMetaFields
          :key="note.id"
          :note="note"
          :clients="clientOptions"
          :projects="projectOptions"
          :workspaces="workspaceOptions"
        />
        <p v-if="failed" class="error" role="alert" data-test="note-delete-error">
          {{ $t('notes.actionFailed') }}
        </p>

        <p v-if="session.state.value === 'unreadable'" class="callout" data-test="note-unreadable">
          {{ $t('notes.updateApp') }}
        </p>
        <NoteUnlockForm
          v-else-if="session.state.value !== 'open'"
          :key="note.id"
          ref="unlockForm"
          :unlock="session.unlock"
          :wrong="session.wrongPassword.value"
        />
        <template v-else>
          <p
            v-if="session.changedElsewhere.value"
            class="callout"
            role="status"
            data-test="note-changed-elsewhere"
          >
            {{ $t('notes.changedElsewhere') }}
            <RouterLink v-if="copy" :to="`/notes/${copy.id}`" data-test="note-copy">
              {{ $t('notes.openCopy') }}
            </RouterLink>
          </p>
          <MarkdownEditor
            :key="note.id"
            v-model="text"
            class="body"
            :private="encrypted"
            :todo-from-line="!encrypted"
            :label="$t('notes.textLabel')"
            :placeholder="$t('notes.textPlaceholder')"
            @save="session.flush()"
            @todo="todoTitle = $event"
          />
          <p v-if="session.tooLong.value" class="muted" role="status" data-test="note-too-long">
            {{ $t('notes.tooLong') }}
          </p>
        </template>
      </template>

      <div v-else-if="notes.loaded" class="stack" data-test="note-not-found">
        <p>{{ $t('notes.notFound') }}</p>
        <RouterLink to="/notes">{{ $t('notes.backToNotes') }}</RouterLink>
      </div>
      <p v-else class="muted">{{ $t('common.loading') }}</p>
    </div>

    <NoteTodoDialog
      v-if="todoTitle !== null && note && !encrypted"
      :key="`todo-${note.id}`"
      :note="note"
      :title="todoTitle"
      @close="todoTitle = null"
    />
    <ChangeNotePasswordModal
      v-if="changing && encrypted && session.state.value === 'open'"
      :key="`password-${note?.id}`"
      :change="session.changePassword"
      @close="changing = false"
    />
    <ConfirmDialog
      v-if="confirming"
      :key="`delete-${note?.id}`"
      danger
      :title="$t('notes.deleteTitle')"
      :message="$t('notes.deleteBody')"
      :confirm-label="$t('common.delete')"
      @confirm="remove()"
      @cancel="confirming = false"
    />
  </section>
</template>

<style scoped>
/* one column of a readable width (about 75 characters of text), centred */
.sheet {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
  width: 100%;
  max-width: 760px;
  margin: 0 auto;
}
.callout {
  margin: 0;
  padding: var(--space-2) var(--space-3);
  border-left: 3px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--surface-hover);
  font-size: 0.875rem;
}
/* the text is what the page is for: room to write without growing first.
   The editor's recessed fill is the page's own colour here, so the text
   sits on a card of its own. */
.body :deep(.md-rest),
.body :deep(.md-box) {
  min-height: 16rem;
  background: var(--note-bg, var(--surface));
}
.body :deep(.md-input) {
  min-height: calc(16rem - 2px - var(--md-toolbar-h));
}
.body :deep(.md-rest) {
  line-height: 1.6;
}
/* the grey text darker on a colour (see noteTint) */
.tinted .body {
  --text-muted: var(--note-muted);
}
.body :deep(.md-rest:not(:hover)) {
  border-color: var(--note-edge, var(--border));
}
.muted {
  margin: 0;
  color: var(--text-muted);
}
.error {
  margin: 0;
  font-size: 0.85rem;
  color: var(--danger);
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
