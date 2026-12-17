import { saveNotesBeforeQuit } from '@/notes/quitSave'
import { onMounted, onUnmounted, watch } from 'vue'
import { useRouter } from 'vue-router'
import { isTauri } from '@/storage'
import { useKeymapStore } from '@/stores/keymap'
import { useProjectsStore } from '@/stores/projects'
import { useClientsStore } from '@/stores/clients'
import { useSettingsStore } from '@/stores/settings'
import { useUiStore } from '@/stores/ui'
import { createCommands, knownCommands, runCommand, type Command } from '@/keymap/commands'
import type { KnownCommands } from '@/keymap/schema'
import { readContext } from '@/keymap/context'
import { installDispatcher } from '@/keymap/dispatcher'
import { syncGlobalShortcuts, tauriGlobalShortcutApi } from '@/keymap/globalShortcuts'
import { keymapPersistence } from '@/keymap/persistence'
import { isMacPlatform } from '@/keymap/stroke'
import { useAiChatAvailability } from '@/composables/useAiChatAvailability'
import { useBreakToggle } from '@/composables/useBreakToggle'
import { useTimerControls } from '@/composables/useTimerControls'
import { createLogger } from '@/utils/log'

const log = createLogger('keymap')

/**
 * Build the command registry with no side effects. Any component may call this;
 * only `useKeymap` installs listeners.
 */
export function useCommandRegistry(): {
  commands: Map<string, Command>
  known: KnownCommands
  run: (id: string) => void
} {
  const router = useRouter()
  const settings = useSettingsStore()
  const ui = useUiStore()
  const projects = useProjectsStore()
  const clients = useClientsStore()
  const timerControls = useTimerControls()
  const breaks = useBreakToggle()
  const desktop = isTauri()
  const aiChat = useAiChatAvailability()

  const commands = createCommands({
    router: { push: (path: string) => router.push(path) },
    settings,
    ui,
    timerControls,
    breaks,
    desktop,
    canAddTask: () => projects.items.length > 0 || clients.items.length > 0,
    openKeymapFile: async () => {
      if (!desktop) {
        await router.push('/settings')
        return
      }
      const { invoke } = await import('@tauri-apps/api/core')
      await invoke('open_keymap_file').catch(() => {})
    },
    quit: async () => {
      if (!desktop) return
      await saveNotesBeforeQuit()
      const { invoke } = await import('@tauri-apps/api/core')
      await invoke('quit_app').catch(() => {})
    },
    aiChatShown: () => aiChat.shown.value,
    togglePanel: (id: string) => {
      const route = router.currentRoute.value
      void router.replace({
        path: route.path,
        query: { ...route.query, panel: route.query.panel === id ? undefined : id },
      })
    },
  })
  return {
    commands,
    known: knownCommands(commands),
    // the OS-global shortcut path: same enabled-guard and error handling as
    // the in-app dispatcher, via the shared helper, so neither can drift
    run: (id: string) => runCommand(commands.get(id), id),
  }
}

/**
 * Install the keybinding system: registry → store → dispatcher → OS shortcuts.
 * Call exactly once, from App.vue.
 */
export function useKeymap(): { commands: Map<string, Command> } {
  const ui = useUiStore()
  const keymap = useKeymapStore()
  const desktop = isTauri()
  const { commands, known, run } = useCommandRegistry()

  let uninstall: (() => void) | null = null
  let unwatch: (() => void) | null = null
  let disposed = false
  // single-flight: `keymap.load()` reassigns `userRecords`, which the `watch`
  // below reacts to, AND `onMounted` awaits an explicit sync — both can fire
  // within the same tick. Chaining every call onto one promise (rather than
  // letting them run concurrently) means the second call always waits for the
  // first's `unregisterAll()` + register loop to finish, so they can never
  // interleave and race each other's registrations into fabricated errors.
  let syncChain: Promise<void> = Promise.resolve()

  function syncGlobals(): Promise<void> {
    if (!desktop) return Promise.resolve()
    syncChain = syncChain
      .catch(() => {})
      .then(async () => {
        const api = await tauriGlobalShortcutApi()
        keymap.globalErrors = await syncGlobalShortcuts(keymap.bindings, run, api)
      })
    return syncChain
  }

  onMounted(async () => {
    uninstall = installDispatcher(window, {
      getBindings: () => keymap.bindings,
      getCommand: (id) => commands.get(id),
      readContext: () => readContext(document),
      isMac: isMacPlatform(),
      onPendingChange: (text) => ui.setPendingChord(text),
      suspended: () => ui.recordingKeys,
    })

    try {
      await keymap.load(known)
      // an unmount can land while `load()` is in flight; skip the now-pointless sync
      if (!disposed) await syncGlobals()
    } catch (err) {
      log.error('failed to load the user keymap or sync global shortcuts', err)
    }

    try {
      const w = await keymapPersistence.watch((text) => keymap.applyText(text, known))
      if (disposed) w()
      else unwatch = w
    } catch (err) {
      log.error('failed to watch keymap.json for external edits', err)
    }
  })

  // shallow: `bindings` is a computed that returns a fresh array on every
  // recompute, so a shallow watch already fires on every real change.
  watch(
    () => keymap.bindings,
    () => void syncGlobals(),
  )

  onUnmounted(() => {
    disposed = true
    uninstall?.()
    unwatch?.()
    ui.setPendingChord(null)
  })

  return { commands }
}
