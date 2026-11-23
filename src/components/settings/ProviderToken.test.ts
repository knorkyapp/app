import { describe, it, expect } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import ProviderToken from './ProviderToken.vue'
import type { TokenCheck } from '@/integrations/issues/types'
import type { TokenVault } from '@/integrations/tokenVault'

function vaultAnswering(check: TokenCheck): TokenVault {
  return {
    has: async () => false,
    save: async () => check,
    test: async () => check,
    remove: async () => {},
  }
}

async function saveWith(check: TokenCheck) {
  const wrapper = mount(ProviderToken, {
    props: {
      account: 'svc',
      descKey: 'integrations.stored',
      tokenUrl: 'https://example.com/tokens',
      verify: async () => check,
      vault: vaultAnswering(check),
    },
  })
  await flushPromises()
  await wrapper.get('[data-test="svc-token"]').setValue('a-token')
  await wrapper.get('[data-test="svc-save"]').trigger('click')
  await flushPromises()
  return wrapper
}

describe('ProviderToken', () => {
  it('names the account the service reports', async () => {
    const wrapper = await saveWith({ ok: true, name: 'Ada' })
    expect(wrapper.get('[data-test="svc-ok"]').text()).toBe('Connected as Ada')
  })

  it('says it is connected, without an empty "as", when the service names no account', async () => {
    const wrapper = await saveWith({ ok: true })
    expect(wrapper.get('[data-test="svc-ok"]').text()).toBe('Connected.')
  })
})
