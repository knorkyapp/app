import { watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { isTauri } from '@/storage'
import { APP_NAME } from '@/config/app'
import { createLogger } from '@/utils/log'

const log = createLogger('tray')

/**
 * Desktop only: the tray menu and its tooltip are drawn by Rust, which does
 * not know the user's language. The window sends the words at launch and on
 * every change of language.
 */
export function useTrayLabels(): void {
  const { t, locale } = useI18n()

  async function send(): Promise<void> {
    if (!isTauri()) return
    const { invoke } = await import('@tauri-apps/api/core')
    try {
      await invoke('set_tray_labels', {
        show: t('tray.show', { app: APP_NAME }),
        quit: t('tray.quit'),
        tracking: t('tray.tracking'),
      })
    } catch (e) {
      log.warn('could not send the tray its words', e)
    }
  }

  watch(locale, () => void send(), { immediate: true })
}
