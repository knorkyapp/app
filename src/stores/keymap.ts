import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { DEFAULT_KEYMAP } from '@/keymap/defaults'
import { keymapPersistence } from '@/keymap/persistence'
import { resolveKeymap } from '@/keymap/resolve'
import { hasModifier, parseKeys } from '@/keymap/stroke'
import {
  parseKeymapJson,
  serializeKeymap,
  type KeymapProblem,
  type KeymapRecord,
  type KnownCommands,
  type RejectedRecord,
} from '@/keymap/schema'

/** The user keymap layer plus everything derived from it. */
export const useKeymapStore = defineStore('keymap', () => {
  const userRecords = ref<KeymapRecord[]>([])
  const problems = ref<KeymapProblem[]>([])
  /** raw entries from keymap.json that failed validation; kept verbatim so a
   *  typo'd line survives every subsequent save instead of being dropped */
  const rejectedRecords = ref<RejectedRecord[]>([])
  /** OS registrations that were refused (another app owns the shortcut) */
  const globalErrors = ref<{ keys: string; message: string }[]>([])
  /** commands allowed to carry `global: true`, so a rebind can preserve it */
  const globalCapable = ref<Set<string>>(new Set())

  const resolved = computed(() => resolveKeymap([...DEFAULT_KEYMAP], userRecords.value))
  const bindings = computed(() => resolved.value.bindings)
  const conflicts = computed(() => resolved.value.conflicts)

  /** Replace the user layer from raw keymap.json text. */
  function applyText(text: string, known: KnownCommands) {
    globalCapable.value = new Set(known.globalCapable)
    const result = parseKeymapJson(text, known)
    userRecords.value = result.records
    problems.value = result.problems
    rejectedRecords.value = result.rejected
  }

  async function load(known: KnownCommands): Promise<void> {
    globalCapable.value = new Set(known.globalCapable)
    const text = await keymapPersistence.read()
    if (text === null) {
      userRecords.value = []
      problems.value = []
      rejectedRecords.value = []
      return
    }
    applyText(text, known)
  }

  async function save(): Promise<void> {
    await keymapPersistence.write(serializeKeymap(userRecords.value, rejectedRecords.value))
  }

  /** The shipped binding for a command, if it has one. */
  function defaultKeysFor(commandId: string): string[] {
    return DEFAULT_KEYMAP.filter((r) => r.command === commandId).map((r) => r.keys)
  }

  async function setBinding(commandId: string, keys: string): Promise<void> {
    const withoutCommand = userRecords.value.filter((r) => r.command !== commandId)
    const defaultKeys = defaultKeysFor(commandId)
    // a rebind must also silence the shipped default, or the old keys keep firing
    const unbinds: KeymapRecord[] = defaultKeys
      .filter((k) => k !== keys)
      .filter((k) => !withoutCommand.some((r) => r.keys === k && r.command === null))
      .map((k) => ({ keys: k, command: null }))
    // rebinding to a key that is already the command's live shipped default is a no-op:
    // writing a user record here would just duplicate the binding the default already provides
    const isOwnLiveDefault =
      defaultKeys.includes(keys) &&
      !withoutCommand.some((r) => r.keys === keys && r.command === null)
    // a global-capable command (only timer.toggle today) must keep firing while
    // unfocused after a rebind, or the whole point of "global" quietly disappears.
    // A global binding can't be a chord, and a modifier-less stroke can't be a
    // system-wide OS hotkey either (OS-level registration would swallow that key
    // everywhere), so only preserve it for a single, modifier-bearing stroke.
    // When the guard rejects, the rebind still lands as a normal in-app binding
    // (the `global` flag is simply omitted below) — it never fails outright.
    const chord = parseKeys(keys)
    const preserveGlobal =
      globalCapable.value.has(commandId) && chord.length === 1 && hasModifier(chord[0])
    const bind: KeymapRecord[] = isOwnLiveDefault
      ? []
      : [{ keys, command: commandId, ...(preserveGlobal ? { global: true } : {}) }]
    userRecords.value = [...withoutCommand, ...unbinds, ...bind]
    await save()
  }

  async function clearBinding(commandId: string): Promise<void> {
    const withoutCommand = userRecords.value.filter((r) => r.command !== commandId)
    const unbinds: KeymapRecord[] = defaultKeysFor(commandId)
      .filter((k) => !withoutCommand.some((r) => r.keys === k && r.command === null))
      .map((k) => ({ keys: k, command: null }))
    userRecords.value = [...withoutCommand, ...unbinds]
    await save()
  }

  async function resetAll(): Promise<void> {
    userRecords.value = []
    problems.value = []
    rejectedRecords.value = []
    await save()
  }

  return {
    userRecords,
    problems,
    rejectedRecords,
    globalErrors,
    bindings,
    conflicts,
    load,
    applyText,
    save,
    setBinding,
    clearBinding,
    resetAll,
  }
})
