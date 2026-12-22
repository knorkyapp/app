import { describe, it, expect, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { History } from '@lucide/vue'
import { resetSettingsSearch, useSettingsSearch } from '@/composables/useSettingsSearch'
import SettingsCard from './SettingsCard.vue'

function mountCard(props: Record<string, unknown> = {}, slots: Record<string, string> = {}) {
  return mount(SettingsCard, {
    props: { icon: History, titleKey: 'settings.accent', ...props },
    slots,
  })
}

describe('SettingsCard', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    resetSettingsSearch()
  })

  it('renders the translated title, the description and an icon', () => {
    const w = mountCard({ descKey: 'settings.idleDesc' })
    expect(w.find('h3').text()).toBe('Accent')
    expect(w.text()).toContain('timer is running')
    expect(w.find('.mark svg').exists()).toBe(true)
  })

  it('renders body, action and footer only when given', () => {
    const bare = mountCard()
    expect(bare.find('.body').exists()).toBe(false)
    expect(bare.find('.action').exists()).toBe(false)
    expect(bare.find('footer').exists()).toBe(false)

    const full = mountCard(
      {},
      {
        default: '<p data-test="inside">x</p>',
        action: '<button data-test="act">go</button>',
        footer: '<span data-test="foot">f</span>',
      },
    )
    expect(full.find('.body [data-test="inside"]').exists()).toBe(true)
    expect(full.find('.action [data-test="act"]').exists()).toBe(true)
    expect(full.find('footer [data-test="foot"]').exists()).toBe(true)
  })

  it('highlights only while its own id is a search hit', async () => {
    let api!: ReturnType<typeof useSettingsSearch>
    mount({
      setup() {
        api = useSettingsSearch()
        return () => null
      },
    })

    const w = mountCard({ id: 'accent' })
    expect(w.attributes('data-setting')).toBe('accent')
    expect(w.classes()).not.toContain('hit')

    api.query.value = 'accent'
    await w.vm.$nextTick()
    expect(w.classes()).toContain('hit')

    api.query.value = 'font'
    await w.vm.$nextTick()
    expect(w.classes()).not.toContain('hit')
  })
})
