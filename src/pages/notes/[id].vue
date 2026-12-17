<script setup lang="ts">
import { computed, nextTick, onMounted, ref, useTemplateRef, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { useBreadcrumbs } from '@/composables/useBreadcrumbs'
import { useNotesStore } from '@/stores/notes'
import { useClientsStore } from '@/stores/clients'
import { useProjectsStore } from '@/stores/projects'
import { isDefaultProject } from '@/domain/defaultProject'
import { useNoteSession } from '@/notes/useNoteSession'
import { announce } from '@/a11y/announcer'
import { createLogger } from '@/utils/log'
import ConfirmDialog from '@/components/ConfirmDialog.vue'
import MarkdownEditor from '@/components/MarkdownEditor.vue'
import ChangeNotePasswordModal from '@/components/notes/ChangeNotePasswordModal.vue'
import NoteMetaFields from '@/components/notes/NoteMetaFields.vue'
import NoteStatusBar from '@/components/notes/NoteStatusBar.vue'
import NoteUnlockForm from '@/components/notes/NoteUnlockForm.vue'

// One note: its title, day and place, and its text. A normal note opens at
// once; an encrypted one asks for its password first, and while it is locked
// nothing on this page holds its text.
const route = useRoute('/notes/[id]')
const router = useRouter()
const { t } = useI18n()
const log = createLogger('notes')
const notes = useNotesStore()
const clients = useClientsStore()
const projects = useProjectsStore()

const note = computed(() => notes.items.find((n) => n.id === route.params.id) ?? null)
const session = useNoteSession(note)
const text = session.text
const encrypted = computed(() => note.value?.type === 'encrypted')

onMounted(() => Promise.all([notes.load(), clients.load(), projects.load()]))

useBreadcrumbs(() => [
  { label: t('notes.title'), to: '/notes' },
  { label: note.value ? note.value.title || t('notes.untitled') : t('notes.title') },
])

const clientOptions = computed(() =>
  clients.items.filter((c) => !c.archived || c.id === note.value?.clientId),
)
const projectOptions = computed(() =>
  projects.items.filter(
    (p) => (!p.archived && !isDefaultProject(p)) || p.id === note.value?.projectId,
  ),
)

/** A copy made from this one: the note it is a second version of, while that is live. */
const original = computed(() =>
  note.value?.conflictOf
    ? (notes.items.find((n) => n.id === note.value?.conflictOf) ?? null)
    : null,
)
/** The copy of this session's text, once it has arrived. */
const copy = computed(() => {
  const id = note.value?.id
  const rev = session.changedElsewhere.value ? session.lastRev() : null
  if (!id || rev === null) return null
  return notes.items.find((n) => n.conflictOf === id && n.bodyRev === rev) ?? null
})

const unlockForm = useTemplateRef<InstanceType<typeof NoteUnlockForm>>('unlockForm')
const changing = ref(false)
const confirming = ref(false)
const failed = ref(false)

async function lockNow(): Promise<void> {
  await session.lock()
  await nextTick()
  unlockForm.value?.focus()
}

// A dialog about an open note goes when the note locks; locking is announced.
let openFor: string | undefined
watch(session.state, (now, was) => {
  if (now === 'open') openFor = note.value?.id
  if (now !== 'open') changing.value = false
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
  <section class="page stack note-page">
    <template v-if="note">
      <h1 class="sr-only">{{ note.title || $t('notes.untitled') }}</h1>
      <p v-if="note.conflictOf" class="conflict" data-test="note-conflict">
        <i18n-t keypath="notes.secondVersionOf" tag="span">
          <template #title>
            <RouterLink v-if="original" :to="`/notes/${original.id}`" data-test="note-original">
              {{ original.title || $t('notes.untitled') }}
            </RouterLink>
            <template v-else>{{ note.title || $t('notes.untitled') }}</template>
          </template>
        </i18n-t>
      </p>

      <NoteMetaFields :note="note" :clients="clientOptions" :projects="projectOptions" />
      <p v-if="failed" class="error" role="alert" data-test="note-delete-error">
        {{ $t('notes.actionFailed') }}
      </p>

      <p v-if="session.state.value === 'unreadable'" class="muted" data-test="note-unreadable">
        {{ $t('notes.updateApp') }}
      </p>
      <NoteUnlockForm
        v-else-if="session.state.value !== 'open'"
        ref="unlockForm"
        :unlock="session.unlock"
        :wrong="session.wrongPassword.value"
      />
      <template v-else>
        <p v-if="session.changedElsewhere.value" role="status" data-test="note-changed-elsewhere">
          {{ $t('notes.changedElsewhere') }}
          <RouterLink v-if="copy" :to="`/notes/${copy.id}`" data-test="note-copy">
            {{ $t('notes.openCopy') }}
          </RouterLink>
        </p>
        <NoteStatusBar
          :encrypted="encrypted"
          :saving="session.saving.value"
          :unsaved="session.unsaved.value"
          :save-failed="session.saveFailed.value"
          @lock="lockNow()"
          @change-password="changing = true"
          @remove="confirming = true"
        />
        <MarkdownEditor
          v-model="text"
          :private="encrypted"
          :label="$t('notes.textLabel')"
          :placeholder="$t('notes.textPlaceholder')"
          @save="session.flush()"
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

    <ChangeNotePasswordModal
      v-if="changing"
      :change="session.changePassword"
      @close="changing = false"
    />
    <ConfirmDialog
      v-if="confirming"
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
.conflict,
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
