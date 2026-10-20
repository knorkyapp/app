import { describe, it, expect, vi, beforeEach } from 'vitest'
import { nextTick, defineComponent } from 'vue'
import { mount } from '@vue/test-utils'
import { i18n } from '@/i18n'
import { APP_NAME } from '@/config/app'

const invoke = vi.fn(async (...args: unknown[]) => void args)
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...a: unknown[]) => invoke(...a) }))
let desktop = true
vi.mock('@/storage', () => ({ isTauri: () => desktop }))

import { useTrayLabels } from './useTrayLabels'

const Host = defineComponent({
  setup() {
    useTrayLabels()
    return () => null
  },
})

describe('useTrayLabels', () => {
  beforeEach(() => {
    invoke.mockClear()
    desktop = true
    i18n.global.locale.value = 'en'
  })

  it('sends the tray its words at launch and again when the language changes', async () => {
    mount(Host, { global: { plugins: [i18n] } })
    await vi.waitFor(() =>
      expect(invoke).toHaveBeenLastCalledWith('set_tray_labels', {
        show: `Show ${APP_NAME}`,
        quit: 'Quit',
        tracking: 'tracking',
      }),
    )
    i18n.global.locale.value = 'de'
    await nextTick()
    await vi.waitFor(() =>
      expect(invoke).toHaveBeenLastCalledWith('set_tray_labels', {
        show: `${APP_NAME} anzeigen`,
        quit: 'Beenden',
        tracking: 'läuft',
      }),
    )
  })

  it('does nothing in the web app', async () => {
    desktop = false
    mount(Host, { global: { plugins: [i18n] } })
    await nextTick()
    expect(invoke).not.toHaveBeenCalled()
  })
})
