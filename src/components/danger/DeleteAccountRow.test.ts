import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { useAccountStore } from '@/stores/account'
import { usePlanStore } from '@/stores/plan'
import { WaitingChangesError } from '@/composables/useAccountDataWipe'
import DeleteAccountRow from './DeleteAccountRow.vue'

const remove = vi.hoisted(() => ({ run: vi.fn() }))
vi.mock('@/composables/useAccountDataWipe', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/composables/useAccountDataWipe')>()),
  deleteAccount: () => remove.run(),
}))

function mountRow(
  options: { signedIn?: boolean; canDelete?: boolean; manageUrl?: string | null } = {},
) {
  const pinia = createPinia()
  setActivePinia(pinia)
  const { signedIn = true, canDelete = true, manageUrl = null } = options
  if (signedIn)
    useAccountStore().account = { endpoint: 'e', subject: 'u1', email: null, name: null }
  usePlanStore().cached = {
    subject: 'u1',
    answer: {
      capabilities: {
        version: 1,
        label: null,
        limits: { workspaces: null, clients: null, projects: null, tasks: null },
        features: [],
      },
      upgradeUrl: null,
      manageUrl,
      canDeleteAccount: canDelete,
    },
  }
  return mount(DeleteAccountRow, { global: { plugins: [pinia] } })
}

describe('DeleteAccountRow', () => {
  const reload = vi.fn()
  beforeEach(() => {
    remove.run = vi.fn()
    reload.mockReset()
    Object.defineProperty(window, 'location', { configurable: true, value: { reload } })
  })
  afterEach(() => vi.restoreAllMocks())

  it('is not there when the server cannot delete accounts, or nobody is signed in', () => {
    expect(mountRow({ canDelete: false }).find('[data-test="delete-account"]').exists()).toBe(false)
    expect(mountRow({ signedIn: false }).find('[data-test="delete-account"]').exists()).toBe(false)
  })

  it('deletes only after the confirmation words are typed, then reloads', async () => {
    const wrapper = mountRow()
    await wrapper.get('[data-test="delete-account"]').trigger('click')
    const confirm = wrapper.get('[data-test="delete-account-confirm"]')
    expect(confirm.attributes('disabled')).toBeDefined()

    await wrapper.get('[data-test="delete-account-input"]').setValue('DELETE')
    expect(confirm.attributes('disabled')).toBeDefined()
    await wrapper.get('[data-test="delete-account-input"]').setValue('DELETE ACCOUNT')
    await confirm.trigger('click')
    await flushPromises()

    expect(remove.run).toHaveBeenCalledOnce()
    expect(reload).toHaveBeenCalledOnce()
  })

  it('says why when the delete fails, and does not reload', async () => {
    remove.run = vi.fn().mockRejectedValue(new WaitingChangesError(2))
    const wrapper = mountRow()
    await wrapper.get('[data-test="delete-account"]').trigger('click')
    await wrapper.get('[data-test="delete-account-input"]').setValue('DELETE ACCOUNT')
    await wrapper.get('[data-test="delete-account-confirm"]').trigger('click')
    await flushPromises()

    expect(wrapper.get('[data-test="delete-account-error"]').text()).toContain('2')
    expect(reload).not.toHaveBeenCalled()
  })

  it('reminds to cancel a paid plan when the server has a page for it', async () => {
    const wrapper = mountRow({ manageUrl: 'https://example.com/plan' })
    await wrapper.get('[data-test="delete-account"]').trigger('click')
    expect(wrapper.find('[data-test="delete-account-plan"]').exists()).toBe(true)
  })
})
