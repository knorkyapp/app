import { defineStore } from 'pinia'
import { ref } from 'vue'

/** How long a status-bar flash stays up before clearing itself. */
export const STATUS_FLASH_MS = 5000

export type StatusFlashTone = 'info' | 'error'

export interface StatusFlash {
  message: string
  tone: StatusFlashTone
}

/**
 * Transient UI state that both chrome controls and keymap commands drive, so a
 * command and its button always take the same path.
 */
export const useUiStore = defineStore('ui', () => {
  const searchOpen = ref(false)
  const addTaskOpen = ref(false)
  /** The new-note dialog, on the notes page. */
  const newNoteOpen = ref(false)
  /**
   * "Create more" in the new-task dialog: after a create, the dialog stays
   * open and empty for the next one. Kept while the app runs, so a batch of
   * tasks needs the switch only once.
   */
  const createMoreTasks = ref(false)
  /** The keyboard shortcuts list. */
  const shortcutsOpen = ref(false)
  /** rendered prefix of an in-flight chord, shown in the status bar */
  const pendingChord = ref<string | null>(null)
  /** true while a multi-task resume is in flight (keeps the +N badge stable) */
  const resuming = ref(false)
  const resumingExtra = ref(0)
  /** true while the Settings keymap recorder is capturing a stroke; suspends
   *  the global dispatcher so it can't steal the very key being recorded */
  const recordingKeys = ref(false)
  /** On a phone, the sidebar slides in over the content while this is set. */
  const drawerOpen = ref(false)
  /** The sync details, opened from the sync button in the status bar. */
  const syncPanelOpen = ref(false)
  /**
   * The running task left the title bar for the floating player: the bar had
   * no room for it (a phone, or a narrow window). Set by the title bar, which
   * measures; read by the shell, which shows the floating player.
   */
  const playerFloats = ref(false)
  function setPlayerFloats(floats: boolean) {
    playerFloats.value = floats
  }
  /**
   * A short-lived message in the status bar, for work that finished on its own
   * rather than because the user pressed something — a scheduled backup, say.
   * The bar is the right home for it: a modal toast would interrupt, and
   * something that happened in the background should not.
   */
  const statusFlash = ref<StatusFlash | null>(null)
  let flashTimer: ReturnType<typeof setTimeout> | null = null

  function clearStatusFlash() {
    if (flashTimer) clearTimeout(flashTimer)
    flashTimer = null
    statusFlash.value = null
  }

  /**
   * Show `message` in the status bar, clearing it after `ms`. A second flash
   * replaces the first outright and restarts the clock, so two backups a minute
   * apart cannot leave the earlier one's timer to cut the later one short.
   */
  function flashStatus(message: string, tone: StatusFlashTone = 'info', ms = STATUS_FLASH_MS) {
    if (flashTimer) clearTimeout(flashTimer)
    statusFlash.value = { message, tone }
    flashTimer = setTimeout(() => {
      statusFlash.value = null
      flashTimer = null
    }, ms)
  }

  function openSearch() {
    searchOpen.value = true
  }
  function closeSearch() {
    searchOpen.value = false
  }
  function openShortcuts() {
    shortcutsOpen.value = true
  }
  function closeShortcuts() {
    shortcutsOpen.value = false
  }
  function openAddTask() {
    addTaskOpen.value = true
  }
  function closeAddTask() {
    addTaskOpen.value = false
  }
  function openNewNote() {
    newNoteOpen.value = true
  }
  function closeNewNote() {
    newNoteOpen.value = false
  }
  function setPendingChord(text: string | null) {
    pendingChord.value = text
  }
  function setRecordingKeys(value: boolean) {
    recordingKeys.value = value
  }
  function openDrawer() {
    drawerOpen.value = true
  }
  function closeDrawer() {
    drawerOpen.value = false
  }
  function openSyncPanel() {
    syncPanelOpen.value = true
  }
  function closeSyncPanel() {
    syncPanelOpen.value = false
  }

  return {
    searchOpen,
    addTaskOpen,
    newNoteOpen,
    createMoreTasks,
    shortcutsOpen,
    openShortcuts,
    closeShortcuts,
    pendingChord,
    resuming,
    resumingExtra,
    recordingKeys,
    drawerOpen,
    playerFloats,
    setPlayerFloats,
    statusFlash,
    flashStatus,
    clearStatusFlash,
    openSearch,
    closeSearch,
    openAddTask,
    openNewNote,
    closeNewNote,
    closeAddTask,
    setPendingChord,
    setRecordingKeys,
    openDrawer,
    closeDrawer,
    syncPanelOpen,
    openSyncPanel,
    closeSyncPanel,
  }
})
