import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import type { NoteType } from '@/domain/notes'
import { clientOfDefaultProject, isDefaultProjectId } from '@/domain/defaultProject'
import { useNotesStore } from '@/stores/notes'
import { createNoteKey, encryptNote, encryptionAvailable } from '@/notes/crypto/noteCipher'
import { handOverNoteKey } from '@/notes/pendingBodies'
import { passwordLongEnough, passwordsMatch } from '@/notes/password'
import { NO_CLIENT_ID } from '@/composables/useTaskScopePicker'
import { announce } from '@/a11y/announcer'
import { localDay } from '@/utils/dueDate'
import { createLogger } from '@/utils/log'

const log = createLogger('notes')

/** Where a new note goes: a client or a project (never both), else only its workspace. */
export interface NoteTarget {
  workspaceId: string
  clientId: string | null
  projectId: string | null
}

/**
 * The place the workspace › client › project pills (useTaskScopePicker) name,
 * as a note's: a client's "No project" is the client itself, a project is the
 * project alone (its client follows from it), and "No client" with no project
 * is the workspace.
 */
export function noteTargetOf(workspaceId: string, bucketId: string, projectId: string): NoteTarget {
  if (projectId !== '' && isDefaultProjectId(projectId)) {
    return { workspaceId, clientId: clientOfDefaultProject(projectId), projectId: null }
  }
  if (projectId !== '') return { workspaceId, clientId: null, projectId }
  const clientId = bucketId !== '' && bucketId !== NO_CLIENT_ID ? bucketId : null
  return { workspaceId, clientId, projectId: null }
}

/**
 * The new-note dialog's state and its create: type, title, text and, for an
 * encrypted note, the password twice. The password and an encrypted note's
 * text are held here, in the dialog, and nowhere else: they are wiped when the
 * dialog goes, and never reach a store, a log, the route or a message. The
 * note's day is the day it is made; its page can change it.
 */
export function useNewNoteForm(target: () => NoteTarget, onCreated: (id: string) => void) {
  const { t } = useI18n()
  const notes = useNotesStore()

  const canEncrypt = encryptionAvailable()
  const type = ref<NoteType>('normal')
  const title = ref('')
  const text = ref('')
  const password = ref('')
  const repeat = ref('')
  const busy = ref(false)
  const failed = ref(false)

  // a note that is no longer encrypted keeps no password
  watch(type, (kind) => kind === 'normal' && wipePassword())

  const hasWorkspace = computed(() => target().workspaceId !== '')
  const canCreate = computed(
    () =>
      !busy.value &&
      hasWorkspace.value &&
      (type.value === 'normal' ||
        (canEncrypt &&
          passwordLongEnough(password.value) &&
          passwordsMatch(password.value, repeat.value))),
  )

  function wipePassword() {
    password.value = ''
    repeat.value = ''
  }
  onBeforeUnmount(() => {
    wipePassword()
    text.value = ''
  })

  async function submit(): Promise<void> {
    if (!canCreate.value) return
    busy.value = true
    failed.value = false
    const name = title.value.trim()
    try {
      const key = type.value === 'encrypted' ? await createNoteKey(password.value) : null
      const body = key ? await encryptNote(key, text.value) : text.value
      const note = await notes.create({
        ...target(),
        type: type.value,
        title: name,
        body,
        noteDate: localDay(),
      })
      // the page that opens takes the key, so it does not ask for the password again
      if (key) handOverNoteKey(note.id, key)
      wipePassword()
      text.value = ''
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
    text,
    password,
    repeat,
    busy,
    failed,
    hasWorkspace,
    canCreate,
    submit,
  }
}
