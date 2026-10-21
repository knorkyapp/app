import { onMounted, ref } from 'vue'
import type { SoundEvent } from '@/sound/catalog'
import {
  CustomSoundError,
  addCustomSound,
  customSounds,
  removeCustomSound,
  type CustomSoundProblem,
} from '@/sound/customSound'
import { createLogger } from '@/utils/log'

const log = createLogger('sound')

/** Why a file was not added or removed: a check it failed, or what went wrong otherwise. */
export type CustomSoundIssue = CustomSoundProblem | 'failed' | 'removeFailed'

/** One own file, as Settings lists it. */
export interface CustomSoundEntry {
  id: string
  name: string
}

/** A file the last change could not add or remove, and why. */
export interface CustomSoundFileIssue {
  name: string
  issue: CustomSoundIssue
}

/** The own sound files of one moment, as Settings shows and changes them. */
export function useCustomSound(event: SoundEvent) {
  const files = ref<readonly CustomSoundEntry[]>([])
  const issues = ref<readonly CustomSoundFileIssue[]>([])
  const busy = ref(false)

  let markLoaded!: () => void
  /** Settles once the stored files are read, or could not be. */
  const loaded = new Promise<void>((resolve) => (markLoaded = resolve))

  onMounted(async () => {
    try {
      files.value = (await customSounds(event)).map(({ id, name }) => ({ id, name }))
    } catch (err) {
      log.warn(`could not read the own ${event} sounds`, err)
    } finally {
      markLoaded()
    }
  })

  async function addOne(file: File): Promise<CustomSoundEntry | CustomSoundFileIssue> {
    try {
      const { id, name } = await addCustomSound(event, file)
      return { id, name }
    } catch (err) {
      if (err instanceof CustomSoundError) return { name: file.name, issue: err.problem }
      log.warn(`could not keep an own ${event} sound`, err)
      return { name: file.name, issue: 'failed' }
    }
  }

  /** Adds each file in turn; returns those kept, and sets `issues` for the rest. */
  async function add(picked: readonly File[]): Promise<CustomSoundEntry[]> {
    issues.value = []
    busy.value = true
    const added: CustomSoundEntry[] = []
    const refused: CustomSoundFileIssue[] = []
    try {
      // one after another: each add counts the files kept before it
      for (const file of picked) {
        const result = await addOne(file)
        if ('issue' in result) refused.push(result)
        else added.push(result)
      }
    } finally {
      files.value = [...files.value, ...added]
      issues.value = refused
      busy.value = false
    }
    return added
  }

  async function remove(id: string): Promise<void> {
    issues.value = []
    try {
      await removeCustomSound(event, id)
      files.value = files.value.filter((f) => f.id !== id)
    } catch (err) {
      log.warn(`could not remove an own ${event} sound`, err)
      const name = files.value.find((f) => f.id === id)?.name ?? ''
      issues.value = [{ name, issue: 'removeFailed' }]
    }
  }

  return { files, issues, busy, loaded, add, remove }
}
