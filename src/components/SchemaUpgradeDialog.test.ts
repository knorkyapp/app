import { describe, it, expect, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { useSchemaUpgradeStore, type UpgradeHold } from '@/stores/schemaUpgrade'
import SchemaUpgradeDialog from './SchemaUpgradeDialog.vue'

function setup(hold: UpgradeHold | null) {
  setActivePinia(createPinia())
  const store = useSchemaUpgradeStore()
  store.hold = hold
  const answer = vi.fn()
  store.answer = answer
  return { wrapper: mount(SchemaUpgradeDialog), answer }
}

describe('SchemaUpgradeDialog', () => {
  it('is not there while nothing holds the launch', () => {
    const { wrapper } = setup(null)
    expect(wrapper.find('[data-test="upgrade-dialog"]').exists()).toBe(false)
  })

  it('counts the upload down, with nothing to click', () => {
    const { wrapper } = setup({ pending: 319, remaining: 120, uploading: true, error: null })

    expect(wrapper.get('[data-test="upgrade-dialog"]').text()).toContain(
      '319 changes made here have not reached the server yet',
    )
    expect(wrapper.get('[data-test="upgrade-progress"]').text()).toBe('Uploading… 120 changes left')
    expect(wrapper.find('button').exists()).toBe(false)
  })

  it('says why the upload stopped, and offers to try again or to keep the rest', async () => {
    const { wrapper, answer } = setup({
      pending: 319,
      remaining: 200,
      uploading: false,
      error: 'Failed to fetch',
    })

    expect(wrapper.get('[data-test="upgrade-error"]').text()).toBe(
      'The upload stopped: Failed to fetch',
    )
    expect(wrapper.text()).toContain('200 changes are still waiting.')
    expect(wrapper.text()).toContain('“Keep them here” rebuilds the database now')

    await wrapper.get('[data-test="upgrade-retry"]').trigger('click')
    await wrapper.get('[data-test="upgrade-keep"]').trigger('click')

    expect(answer.mock.calls).toEqual([['retry'], ['keep']])
  })
})
