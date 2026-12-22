import { describe, it, expect, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { resetSettingsSearch, useSettingsSearch } from '@/composables/useSettingsSearch'
import SettingRow from './SettingRow.vue'

function mountRow(props: Record<string, unknown>) {
  return mount(SettingRow, {
    props: { id: 'accent', labelKey: 'settings.accent', ...props },
    slots: { default: '<select data-test="accent"></select>' },
  })
}

describe('SettingRow', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    resetSettingsSearch()
  })

  it('renders the translated label, the control and the data-setting hook', () => {
    const w = mountRow({})
    expect(w.text()).toContain('Accent')
    expect(w.find('[data-test="accent"]').exists()).toBe(true)
    expect(w.find('[data-setting="accent"]').exists()).toBe(true)
  })

  it('renders the description only when descKey is given', () => {
    expect(mountRow({}).find('[data-test="setting-desc"]').exists()).toBe(false)
    const w = mountRow({
      id: 'idle-threshold',
      labelKey: 'settings.remindAfter',
      descKey: 'settings.idleDesc',
    })
    expect(w.find('[data-test="setting-desc"]').text()).toContain('timer is running')
  })

  it('renders a label element by default and a div when as="div"', () => {
    expect(mountRow({}).element.tagName).toBe('LABEL')
    expect(mountRow({ as: 'div' }).element.tagName).toBe('DIV')
  })

  // useSettingsSearch calls useI18n(), which needs an active component
  // instance, so the query is driven through a mounted probe rather than
  // imported directly.
  it('highlights only while its own id is a search hit', async () => {
    let api!: ReturnType<typeof useSettingsSearch>
    const Probe = {
      setup() {
        api = useSettingsSearch()
        return () => null
      },
    }
    mount(Probe)

    const w = mountRow({})
    expect(w.classes()).not.toContain('hit')

    api.query.value = 'accent'
    await w.vm.$nextTick()
    expect(w.classes()).toContain('hit')

    api.query.value = 'font'
    await w.vm.$nextTick()
    expect(w.classes()).not.toContain('hit')
  })
})
