import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import type { Client, Project } from '@/domain/types'
import type { NoteType } from '@/domain/notes'
import { useNotesStore } from '@/stores/notes'
import { createNoteKey, encryptNote, encryptionAvailable } from '@/notes/crypto/noteCipher'
import { handOverNoteKey } from '@/notes/pendingBodies'
import { passwordLongEnough, passwordsMatch } from '@/notes/password'
import { announce } from '@/a11y/announcer'
import { localDay, isDueDate } from '@/utils/dueDate'
import { createLogger } from '@/utils/log'

const log = createLogger('notes')

export interface NewNoteScope {
  clients: Client[]
  projects: Project[]
  /** Where a note goes when it has neither client nor project. */
  defaultWorkspaceId: string
  /** Where the dialog starts: the client or the project the note is for. */
  presetClientId?: string
  presetProjectId?: string
}

/**
 * The new-note dialog's state and its create. A note hangs on a client or on a
 * project, never both, and its workspace is that of the one it hangs on. The
 * password is held here, in the dialog, and nowhere else: it is wiped when the
 * dialog goes, and never reaches a store, a log, the route or a message.
 */
export function useNewNoteForm(scope: NewNoteScope, onCreated: (id: string) => void) {
  const { t } = useI18n()
  const notes = useNotesStore()

  const canEncrypt = encryptionAvailable()
  const type = ref<NoteType>('normal')
  const title = ref('')
  const noteDate = ref(localDay())
  // at most one of the two: a project wins, as the form's own choice would
  const clientId = ref(scope.presetProjectId ? '' : (scope.presetClientId ?? ''))
  const projectId = ref(scope.presetProjectId ?? '')
  const password = ref('')
  const repeat = ref('')
  const busy = ref(false)
  const failed = ref(false)

  // at most one of the two: the one chosen last stays
  watch(clientId, (id) => id !== '' && (projectId.value = ''))
  watch(projectId, (id) => id !== '' && (clientId.value = ''))
  // a note that is no longer encrypted keeps no password
  watch(type, (kind) => kind === 'normal' && wipePassword())

  const project = computed(() => scope.projects.find((p) => p.id === projectId.value) ?? null)
  const client = computed(() => scope.clients.find((c) => c.id === clientId.value) ?? null)
  /** A chosen project's client, shown as text. */
  const projectClientName = computed(
    () => scope.clients.find((c) => c.id === project.value?.clientId)?.name ?? '',
  )
  const workspaceId = computed(
    () => project.value?.workspaceId ?? client.value?.workspaceId ?? scope.defaultWorkspaceId,
  )

  const canCreate = computed(
    () =>
      !busy.value &&
      workspaceId.value !== '' &&
      isDueDate(noteDate.value) &&
      (type.value === 'normal' ||
        (canEncrypt &&
          passwordLongEnough(password.value) &&
          passwordsMatch(password.value, repeat.value))),
  )

  function wipePassword() {
    password.value = ''
    repeat.value = ''
  }
  onBeforeUnmount(wipePassword)

  async function submit(): Promise<void> {
    if (!canCreate.value) return
    busy.value = true
    failed.value = false
    const name = title.value.trim()
    try {
      // an encrypted note starts as the envelope of an empty text
      const key = type.value === 'encrypted' ? await createNoteKey(password.value) : null
      const body = key ? await encryptNote(key, '') : ''
      const note = await notes.create({
        workspaceId: workspaceId.value,
        clientId: client.value?.id ?? null,
        projectId: project.value?.id ?? null,
        type: type.value,
        title: name,
        body,
        noteDate: noteDate.value,
      })
      // the page that opens takes the key, so it does not ask for the password again
      if (key) handOverNoteKey(note.id, key)
      wipePassword()
      announce(t('notes.created', { title: name || t('notes.untitled') }))
      onCreated(note.id)
    } catch (e) {
      // the error is for the log; it names no password and no text
      log.error('could not create a note', e)
      // the dialog's own alert says it: announcing it as well would read it twice
      failed.value = true
    } finally {
      busy.value = false
    }
  }

  return {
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
  }
}
