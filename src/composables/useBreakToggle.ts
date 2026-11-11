import { ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useBreaksStore } from '@/stores/breaks'
import { useToastsStore } from '@/stores/toasts'

/**
 * Start a break, or end the running one (resuming what it stopped). The title
 * bar's cup and the `break.toggle` command share it, so a failure reads the
 * same from either door.
 */
export function useBreakToggle() {
  const { t } = useI18n()
  const breaks = useBreaksStore()
  const toasts = useToastsStore()
  const busy = ref(false)

  async function toggle(): Promise<void> {
    if (busy.value) return
    busy.value = true
    const ending = breaks.running !== null
    try {
      if (ending) await breaks.end({ resume: true })
      else await breaks.start()
    } catch (e) {
      const error = (e as Error).message
      const key = ending ? 'top.breakEndFailed' : 'idle.breakFailed'
      toasts.show({ message: t(key, { error }) })
    } finally {
      busy.value = false
    }
  }

  return { busy, toggle }
}
