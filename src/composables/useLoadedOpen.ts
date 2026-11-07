import { ref } from 'vue'
import { createLogger } from '@/utils/log'

const log = createLogger('popup')

/**
 * A popup that loads what it shows before it opens. Only the latest request
 * counts: a click that set out to open it while an earlier one was still
 * loading must not open it again after the user closed it, and a close always
 * wins over an open still loading. When `load` fails the popup still opens,
 * with what it had.
 */
export function useLoadedOpen(load: () => Promise<unknown>) {
  const open = ref(false)
  let latest = 0

  async function setOpen(next: boolean): Promise<void> {
    const call = ++latest
    if (next) {
      try {
        await load()
      } catch (err) {
        log.warn('could not load before opening', String(err))
      }
    }
    if (call === latest) open.value = next
  }

  return { open, setOpen }
}
