import { onMounted, ref } from 'vue'
import type { SoundEvent } from '@/sound/catalog'
import {
  CustomSoundError,
  customSoundName,
  removeCustomSound,
  saveCustomSound,
  type CustomSoundProblem,
} from '@/sound/customSound'
import { createLogger } from '@/utils/log'

const log = createLogger('sound')

/** Why the last pick did not work: a check it failed, or 'failed' for anything else. */
export type CustomSoundIssue = CustomSoundProblem | 'failed'

/** The own sound file of one moment, as Settings shows and changes it. */
export function useCustomSound(event: SoundEvent) {
  const name = ref<string | null>(null)
  const issue = ref<CustomSoundIssue | null>(null)
  const busy = ref(false)

  onMounted(async () => {
    try {
      name.value = await customSoundName(event)
    } catch (err) {
      log.warn(`could not read the own ${event} sound`, err)
    }
  })

  /** Keeps `file` as the moment's sound; false, with `issue` set, when it was refused. */
  async function choose(file: File): Promise<boolean> {
    issue.value = null
    busy.value = true
    try {
      await saveCustomSound(event, file)
      name.value = file.name
      return true
    } catch (err) {
      if (err instanceof CustomSoundError) issue.value = err.problem
      else {
        log.warn(`could not keep the own ${event} sound`, err)
        issue.value = 'failed'
      }
      return false
    } finally {
      busy.value = false
    }
  }

  async function remove(): Promise<void> {
    issue.value = null
    try {
      await removeCustomSound(event)
      name.value = null
    } catch (err) {
      log.warn(`could not remove the own ${event} sound`, err)
      issue.value = 'failed'
    }
  }

  return { name, issue, busy, choose, remove }
}
