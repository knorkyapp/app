import { describe, it, expect, beforeEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { i18n } from '@/i18n'
import type { AccountApi } from '@/integrations/accountApi'
import { ApiError } from '@/sync/apiClient'
import ClientShareCard from './ClientShareCard.vue'

type Answer = (method: string, path: string, body: unknown) => string

let answer: Answer
let signedIn = true
const sent: { method: string; path: string; body: unknown }[] = []

vi.mock('@/integrations/accountApi', () => ({
  accountApi: async (): Promise<AccountApi | null> =>
    signedIn
      ? {
          async send(path, init) {
            const method = init.method ?? 'GET'
            const body = typeof init.body === 'string' ? JSON.parse(init.body) : undefined
            sent.push({ method, path, body })
            return answer(method, path, body)
          },
        }
      : null,
}))

const URL_OF_LINK = 'https://app.example.test/share#kns_token'

function row(over: Record<string, unknown> = {}) {
  return {
    client_id: 'c1',
    url: URL_OF_LINK,
    show_amounts: false,
    show_goals: false,
    start_month: '2026-09',
    timezone: 'Asia/Tokyo',
    created_at: '2026-10-01T08:00:00.000Z',
    last_viewed_at: null,
    ...over,
  }
}

async function mountCard() {
  const wrapper = mount(ClientShareCard, { props: { clientId: 'c1' }, attachTo: document.body })
  await flushPromises()
  return wrapper
}

describe('ClientShareCard', () => {
  beforeEach(() => {
    sent.length = 0
    signedIn = true
    i18n.global.locale.value = 'en'
    answer = (method, _path, body) =>
      method === 'GET'
        ? JSON.stringify({ links: [] })
        : JSON.stringify(row(body as Record<string, unknown>))
  })

  it('shows nothing and calls no server while signed out', async () => {
    signedIn = false
    const wrapper = await mountCard()
    expect(wrapper.find('[data-test="client-share"]').exists()).toBe(false)
    expect(sent).toEqual([])
  })

  it('creates a link with amounts and goals off by default', async () => {
    const wrapper = await mountCard()
    expect(wrapper.find('[data-test="client-share-url"]').exists()).toBe(false)
    await wrapper.find('[data-test="client-share-create"]').trigger('click')
    await flushPromises()
    const put = sent.find((s) => s.method === 'PUT')!
    expect(put.path).toBe('/account/share-links/c1')
    expect(put.body).toMatchObject({ show_amounts: false, show_goals: false })
    expect((put.body as { timezone: string }).timezone).toBeTruthy()
    expect(wrapper.get('[data-test="client-share-url"]').text()).toBe(URL_OF_LINK)
    expect(wrapper.get('[data-test="client-share-preview"]').attributes('href')).toBe(URL_OF_LINK)
  })

  it('shows only this client’s link, with its saved choices', async () => {
    answer = () =>
      JSON.stringify({
        links: [
          row({ client_id: 'other', url: 'https://app.example.test/share#kns_other' }),
          row({ show_amounts: true }),
        ],
      })
    const wrapper = await mountCard()
    expect(wrapper.get('[data-test="client-share-url"]').text()).toBe(URL_OF_LINK)
    const amounts = wrapper.get('[data-test="client-share-amounts"]').element as HTMLInputElement
    expect(amounts.checked).toBe(true)
    const start = wrapper.get('[data-test="client-share-start"]').element as HTMLInputElement
    expect(start.value).toBe('2026-09')
  })

  it('saves a changed choice at once and keeps the link’s time zone', async () => {
    answer = (method, _path, body) =>
      method === 'GET'
        ? JSON.stringify({ links: [row()] })
        : JSON.stringify(row(body as Record<string, unknown>))
    const wrapper = await mountCard()
    await wrapper.get('[data-test="client-share-amounts"]').setValue(true)
    await flushPromises()
    const put = sent.find((s) => s.method === 'PUT')!
    expect(put.body).toMatchObject({ show_amounts: true, timezone: 'Asia/Tokyo' })
  })

  it('turns the link off after asking', async () => {
    answer = (method) => (method === 'GET' ? JSON.stringify({ links: [row()] }) : '')
    const wrapper = await mountCard()
    await wrapper.get('[data-test="client-share-revoke"]').trigger('click')
    expect(sent.some((s) => s.method === 'DELETE')).toBe(false)
    const confirm = document.body.querySelector('[data-test="confirm-ok"]') as HTMLElement | null
    expect(confirm).not.toBeNull()
    confirm!.click()
    await flushPromises()
    expect(sent.find((s) => s.method === 'DELETE')!.path).toBe('/account/share-links/c1')
    expect(wrapper.find('[data-test="client-share-url"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('names the plan on a plan without share links', async () => {
    answer = () => {
      throw new ApiError('refused', 'paid plan', 402)
    }
    const wrapper = await mountCard()
    expect(wrapper.find('[data-test="client-share-paid-plan"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="client-share-create"]').exists()).toBe(false)
  })

  it('says so when a save fails, and shows no link', async () => {
    answer = (method) => {
      if (method === 'GET') return JSON.stringify({ links: [] })
      throw new ApiError('retryable', 'boom', 500)
    }
    const wrapper = await mountCard()
    await wrapper.get('[data-test="client-share-create"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-test="client-share-problem"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="client-share-url"]').exists()).toBe(false)
  })
})
