import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { i18n } from '@/i18n'
import type { AccountApi } from '@/integrations/accountApi'
import { ApiError } from '@/sync/apiClient'
import AccountApiKeys from './AccountApiKeys.vue'
import { isOn, setSwitch } from '@/components/ui/switchTesting'

/** The fake server's answer to one request. */
type Answer = (method: string, path: string, body: unknown) => string

let answer: Answer
const sent: { method: string; path: string; body: unknown }[] = []

vi.mock('@/integrations/accountApi', () => ({
  accountApi: async (): Promise<AccountApi> => ({
    async send(path, init) {
      const method = init.method ?? 'GET'
      const body = typeof init.body === 'string' ? JSON.parse(init.body) : undefined
      sent.push({ method, path, body })
      return answer(method, path, body)
    },
  }),
}))

const API_URL = 'https://api.example.test/api/v1'

function key(over: Record<string, unknown> = {}) {
  return {
    id: 'k1',
    name: 'Zapier',
    prefix: 'AbCdEfGh',
    created_at: '2026-10-01T08:00:00.000Z',
    expires_at: '2026-12-30T08:00:00.000Z',
    last_used_at: null,
    expired: false,
    ...over,
  }
}

const list = (keys: unknown[]) => JSON.stringify({ keys, api_url: API_URL })

async function mountBlock() {
  const wrapper = mount(AccountApiKeys, { attachTo: document.body })
  await flushPromises()
  return wrapper
}

describe('AccountApiKeys', () => {
  let writeText: ReturnType<typeof vi.fn>

  beforeEach(() => {
    setActivePinia(createPinia())
    sent.length = 0
    answer = () => list([key()])
    writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
  })

  afterEach(() => {
    i18n.global.locale.value = 'en'
    document.body.innerHTML = ''
  })

  it('lists the keys with their prefix, dates and state', async () => {
    answer = () =>
      list([
        key(),
        key({
          id: 'k2',
          name: 'Old script',
          expired: true,
          expires_at: '2026-10-02T08:00:00.000Z',
          last_used_at: '2026-10-02T07:00:00.000Z',
        }),
        key({ id: 'k3', name: 'Forever', expires_at: null }),
      ])
    const wrapper = await mountBlock()

    const rows = wrapper.findAll('[data-test="api-key-row"]')
    expect(rows).toHaveLength(3)
    expect(rows[0].text()).toContain('Zapier')
    expect(rows[0].text()).toContain('kny_AbCdEfGh…')
    expect(rows[0].text()).toContain('10/01/2026')
    expect(rows[0].text()).toContain('Never used')
    expect(rows[0].text()).toContain('12/30/2026')
    expect(rows[1].text()).toContain('Expired')
    expect(rows[2].text()).toContain('Never expires')
  })

  it('shows the API address and a link to its OpenAPI document', async () => {
    const wrapper = await mountBlock()

    expect(wrapper.find('[data-test="api-keys-address"]').text()).toBe(API_URL)
    expect(wrapper.find('[data-test="api-keys-openapi"]').attributes('href')).toBe(
      `${API_URL}/openapi.json`,
    )
  })

  it('says when there are no keys yet', async () => {
    answer = () => list([])
    const wrapper = await mountBlock()

    expect(wrapper.find('[data-test="api-keys-empty"]').exists()).toBe(true)
    expect(wrapper.findAll('[data-test="api-key-row"]')).toHaveLength(0)
  })

  it('shows the paid-plan note instead of the list on a 402', async () => {
    answer = () => {
      throw new ApiError('refused', 'needs a paid plan', 402)
    }
    const wrapper = await mountBlock()

    expect(wrapper.find('[data-test="api-keys-paid-plan"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="api-key-new"]').exists()).toBe(false)
  })

  it('shows an error with a retry', async () => {
    answer = () => {
      throw new ApiError('retryable', 'offline')
    }
    const wrapper = await mountBlock()
    expect(wrapper.find('[data-test="api-keys-error"]').exists()).toBe(true)

    answer = () => list([key()])
    await wrapper.find('[data-test="api-keys-retry"]').trigger('click')
    await flushPromises()

    expect(wrapper.findAll('[data-test="api-key-row"]')).toHaveLength(1)
  })

  it('makes a key with 90 days by default and shows it once', async () => {
    let made = false
    answer = (method) => {
      if (method === 'POST') {
        made = true
        return JSON.stringify({ ...key({ id: 'k9', name: 'CI' }), key: 'kny_theSecret' })
      }
      return list(made ? [key(), key({ id: 'k9', name: 'CI' })] : [key()])
    }
    const wrapper = await mountBlock()
    const create = wrapper.find('[data-test="api-key-create"]')
    expect(create.attributes('disabled')).toBeDefined()

    await wrapper.find('[data-test="api-key-name"]').setValue('CI')
    expect((wrapper.find('[data-test="api-key-expiry"]').element as HTMLSelectElement).value).toBe(
      '90',
    )
    await wrapper.find('[data-test="api-key-new"]').trigger('submit')
    await flushPromises()

    expect(sent.find((r) => r.method === 'POST')?.body).toEqual({
      name: 'CI',
      expires_in_days: 90,
      read_only: false,
    })
    const dialog = document.querySelector('[data-test="api-key-created"]')
    expect(dialog?.textContent).toContain('kny_theSecret')
    expect(dialog?.textContent).toContain('only once')
    ;(document.querySelector('[data-test="api-key-copy"]') as HTMLButtonElement).click()
    expect(writeText).toHaveBeenCalledWith('kny_theSecret')
    ;(document.querySelector('[data-test="api-key-created-close"]') as HTMLButtonElement).click()
    await flushPromises()
    expect(document.querySelector('[data-test="api-key-created"]')).toBeNull()
    expect(wrapper.text()).not.toContain('kny_theSecret')
  })

  it('makes a key that never expires', async () => {
    answer = (method) =>
      method === 'POST' ? JSON.stringify({ ...key(), key: 'kny_x' }) : list([key()])
    const wrapper = await mountBlock()

    await wrapper.find('[data-test="api-key-name"]').setValue('Forever')
    await wrapper.find('[data-test="api-key-expiry"]').setValue('never')
    await wrapper.find('[data-test="api-key-new"]').trigger('submit')
    await flushPromises()

    expect(sent.find((r) => r.method === 'POST')?.body).toEqual({
      name: 'Forever',
      expires_in_days: null,
      read_only: false,
    })
  })

  it('makes a read-only key and marks it in the list', async () => {
    let made = false
    answer = (method) => {
      if (method === 'POST') {
        made = true
        return JSON.stringify({ ...key({ id: 'k9', read_only: true }), key: 'kny_x' })
      }
      return list(made ? [key(), key({ id: 'k9', name: 'Dashboard', read_only: true })] : [key()])
    }
    const wrapper = await mountBlock()
    expect(wrapper.find('[data-test="api-key-read-only"]').exists()).toBe(true)
    expect(wrapper.findAll('span[data-test="api-key-read-only"]')).toHaveLength(0)

    await wrapper.find('[data-test="api-key-name"]').setValue('Dashboard')
    await setSwitch(wrapper.get('button[data-test="api-key-read-only"]'), true)
    await wrapper.find('[data-test="api-key-new"]').trigger('submit')
    await flushPromises()

    expect(sent.find((r) => r.method === 'POST')?.body).toMatchObject({ read_only: true })
    const badges = wrapper.findAll('span[data-test="api-key-read-only"]')
    expect(badges).toHaveLength(1)
    expect(badges[0].text()).toBe('read only')
    expect(isOn(wrapper.get('button[data-test="api-key-read-only"]'))).toBe(false)
  })

  it('says so when the account already has 25 keys', async () => {
    answer = (method) => {
      if (method === 'POST') throw new ApiError('refused', 'too many', 409)
      return list([key()])
    }
    const wrapper = await mountBlock()

    await wrapper.find('[data-test="api-key-name"]').setValue('One more')
    await wrapper.find('[data-test="api-key-new"]').trigger('submit')
    await flushPromises()

    expect(wrapper.find('[data-test="api-key-create-error"]').text()).toContain('25')
  })

  it('revokes a key only after asking', async () => {
    let revoked = false
    answer = (method) => {
      if (method === 'DELETE') {
        revoked = true
        return ''
      }
      return list(revoked ? [] : [key()])
    }
    const wrapper = await mountBlock()

    await wrapper.find('[data-test="api-key-revoke"]').trigger('click')
    expect(document.querySelector('[data-test="confirm-dialog"]')).not.toBeNull()
    ;(document.querySelector('[data-test="confirm-cancel"]') as HTMLButtonElement).click()
    await flushPromises()
    expect(sent.some((r) => r.method === 'DELETE')).toBe(false)

    await wrapper.find('[data-test="api-key-revoke"]').trigger('click')
    ;(document.querySelector('[data-test="confirm-ok"]') as HTMLButtonElement).click()
    await flushPromises()

    expect(sent.find((r) => r.method === 'DELETE')?.path).toBe('/account/api-keys/k1')
    expect(wrapper.find('[data-test="api-keys-empty"]').exists()).toBe(true)
  })

  it('says so when revoking fails, and keeps the key listed', async () => {
    answer = (method) => {
      if (method === 'DELETE') throw new ApiError('retryable', 'offline')
      return list([key()])
    }
    const wrapper = await mountBlock()

    await wrapper.find('[data-test="api-key-revoke"]').trigger('click')
    ;(document.querySelector('[data-test="confirm-ok"]') as HTMLButtonElement).click()
    await flushPromises()

    expect(wrapper.find('[data-test="api-key-revoke-error"]').text()).toContain('Could not revoke')
    expect(wrapper.findAll('[data-test="api-key-row"]')).toHaveLength(1)
  })

  it('has every word in German too', async () => {
    i18n.global.locale.value = 'de'
    const wrapper = await mountBlock()

    expect(wrapper.text()).toContain('mit einem dieser Schlüssel')
    expect(wrapper.text()).not.toMatch(/settings\.|apiKeys\./)
  })
})
