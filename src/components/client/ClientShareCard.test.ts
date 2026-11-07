import { describe, it, expect, beforeEach, vi } from 'vitest'
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { i18n } from '@/i18n'
import type { AccountApi } from '@/integrations/accountApi'
import { ApiError } from '@/sync/apiClient'
import ClientShareCard from './ClientShareCard.vue'

type Answer = (method: string, path: string, body: unknown) => string

let answer: Answer
let signedIn = true
const sent: { method: string; path: string; body: Record<string, unknown> | undefined }[] = []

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
    id: 'l1',
    client_id: 'c1',
    label: 'Accounting',
    url: URL_OF_LINK,
    sections: ['working', 'month'],
    show_amounts: false,
    start_month: '2026-09',
    timezone: 'Asia/Tokyo',
    created_at: '2026-10-01T08:00:00.000Z',
    last_viewed_at: null,
    ...over,
  }
}

/** The server: `links` to list, and a saved row echoing what was sent. */
function serverWith(links: Record<string, unknown>[]): Answer {
  return (method, path, body) => {
    if (method === 'GET') return JSON.stringify({ links })
    if (method === 'DELETE') return ''
    const id = method === 'POST' ? 'new' : path.split('/').pop()
    return JSON.stringify(row({ ...(body as Record<string, unknown>), id }))
  }
}

async function mountCard() {
  const wrapper = mount(ClientShareCard, { props: { clientId: 'c1' }, attachTo: document.body })
  await flushPromises()
  return wrapper
}

function checkbox(wrapper: VueWrapper, test: string): HTMLInputElement {
  return wrapper.get(`[data-test="${test}"]`).element as HTMLInputElement
}

describe('ClientShareCard', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    sent.length = 0
    signedIn = true
    i18n.global.locale.value = 'en'
    answer = serverWith([])
  })

  it('shows nothing and calls no server while signed out', async () => {
    signedIn = false
    const wrapper = await mountCard()
    expect(wrapper.find('[data-test="client-share"]').exists()).toBe(false)
    expect(sent).toEqual([])
  })

  it('makes a named link with the sections chosen', async () => {
    const wrapper = await mountCard()
    expect(wrapper.find('[data-test="client-share-empty"]').exists()).toBe(true)
    await wrapper.get('[data-test="client-share-new"]').trigger('click')
    // a new link starts with the live work and the month report
    expect(checkbox(wrapper, 'share-form-section-working').checked).toBe(true)
    expect(checkbox(wrapper, 'share-form-section-month').checked).toBe(true)
    expect(checkbox(wrapper, 'share-form-section-goals').checked).toBe(false)
    const save = wrapper.get('[data-test="share-form-save"]')
    expect(save.attributes('disabled')).toBeDefined()

    await wrapper.get('[data-test="share-form-label"]').setValue('  Team status  ')
    await wrapper.get('[data-test="share-form-section-month"]').setValue(false)
    await wrapper.get('[data-test="share-form"]').trigger('submit')
    await flushPromises()

    const post = sent.find((s) => s.method === 'POST')!
    expect(post.path).toBe('/account/share-links')
    expect(post.body).toMatchObject({
      client_id: 'c1',
      label: 'Team status',
      sections: ['working'],
      show_amounts: false,
    })
    expect(post.body?.timezone).toBeTruthy()
    expect(wrapper.find('[data-test="share-form"]').exists()).toBe(false)
    expect(wrapper.get('[data-test="share-link-label"]').text()).toBe('Team status')
    expect(wrapper.get('[data-test="share-link-url"]').text()).toBe(URL_OF_LINK)
  })

  it('offers amounts only with the month report, and sends none without it', async () => {
    const wrapper = await mountCard()
    await wrapper.get('[data-test="client-share-new"]').trigger('click')
    await wrapper.get('[data-test="share-form-label"]').setValue('Goals')
    await wrapper.get('[data-test="share-form-amounts"]').setValue(true)
    await wrapper.get('[data-test="share-form-section-month"]').setValue(false)
    expect(wrapper.find('[data-test="share-form-amounts"]').exists()).toBe(false)
    await wrapper.get('[data-test="share-form-section-working"]').setValue(false)
    await wrapper.get('[data-test="share-form-section-goals"]').setValue(true)
    await wrapper.get('[data-test="share-form"]').trigger('submit')
    await flushPromises()
    expect(sent.find((s) => s.method === 'POST')!.body).toMatchObject({
      sections: ['goals'],
      show_amounts: false,
    })
  })

  it('refuses a link without sections', async () => {
    const wrapper = await mountCard()
    await wrapper.get('[data-test="client-share-new"]').trigger('click')
    await wrapper.get('[data-test="share-form-label"]').setValue('Empty')
    await wrapper.get('[data-test="share-form-section-working"]').setValue(false)
    await wrapper.get('[data-test="share-form-section-month"]').setValue(false)
    expect(wrapper.find('[data-test="share-form-no-section"]').exists()).toBe(true)
    expect(wrapper.get('[data-test="share-form-save"]').attributes('disabled')).toBeDefined()
    await wrapper.get('[data-test="share-form"]').trigger('submit')
    await flushPromises()
    expect(sent.some((s) => s.method === 'POST')).toBe(false)
  })

  it('lists only this client’s links, with what each shows', async () => {
    answer = serverWith([
      row({ id: 'x', client_id: 'other', label: 'Not mine' }),
      row({ sections: ['month', 'goals'], show_amounts: true }),
      row({ id: 'l2', label: 'Live', sections: ['working'], url: null }),
    ])
    const wrapper = await mountCard()
    const links = wrapper.findAll('[data-test="share-link"]')
    expect(links).toHaveLength(2)
    expect(links[0].get('[data-test="share-link-shows"]').text()).toBe(
      'Month report (with amounts) · Goals',
    )
    expect(links[1].get('[data-test="share-link-label"]').text()).toBe('Live')
    expect(links[1].find('[data-test="share-link-unreadable"]').exists()).toBe(true)
    expect(wrapper.text()).not.toContain('Not mine')
  })

  it('changes a link and keeps its time zone', async () => {
    answer = serverWith([row()])
    const wrapper = await mountCard()
    await wrapper.get('[data-test="share-link-edit"]').trigger('click')
    expect((wrapper.get('[data-test="share-form-label"]').element as HTMLInputElement).value).toBe(
      'Accounting',
    )
    await wrapper.get('[data-test="share-form-label"]').setValue('Bookkeeping')
    await wrapper.get('[data-test="share-form-amounts"]').setValue(true)
    await wrapper.get('[data-test="share-form"]').trigger('submit')
    await flushPromises()
    const put = sent.find((s) => s.method === 'PUT')!
    expect(put.path).toBe('/account/share-links/l1')
    expect(put.body).toMatchObject({
      label: 'Bookkeeping',
      show_amounts: true,
      timezone: 'Asia/Tokyo',
      start_month: '2026-09',
    })
    expect(wrapper.get('[data-test="share-link-label"]').text()).toBe('Bookkeeping')
  })

  it('turns one link off after asking, and keeps the others', async () => {
    answer = serverWith([row(), row({ id: 'l2', label: 'Live' })])
    const wrapper = await mountCard()
    await wrapper.findAll('[data-test="share-link-revoke"]')[0].trigger('click')
    expect(sent.some((s) => s.method === 'DELETE')).toBe(false)
    expect(document.body.textContent).toContain('“Accounting”')
    const confirm = document.body.querySelector('[data-test="confirm-ok"]') as HTMLElement | null
    expect(confirm).not.toBeNull()
    confirm!.click()
    await flushPromises()
    expect(sent.find((s) => s.method === 'DELETE')!.path).toBe('/account/share-links/l1')
    const left = wrapper.findAll('[data-test="share-link-label"]').map((l) => l.text())
    expect(left).toEqual(['Live'])
    wrapper.unmount()
  })

  it('offers no new link once the client has ten', async () => {
    answer = serverWith(Array.from({ length: 10 }, (_, i) => row({ id: `l${i}` })))
    const wrapper = await mountCard()
    expect(wrapper.find('[data-test="client-share-new"]').exists()).toBe(false)
    expect(wrapper.get('[data-test="client-share-full"]').text()).toContain('10 links')
  })

  it('names the limit when the server refuses a new link as one too many', async () => {
    answer = (method) => {
      if (method === 'GET') return JSON.stringify({ links: [] })
      throw new ApiError('refused', 'full', 409)
    }
    const wrapper = await mountCard()
    await wrapper.get('[data-test="client-share-new"]').trigger('click')
    await wrapper.get('[data-test="share-form-label"]').setValue('One more')
    await wrapper.get('[data-test="share-form"]').trigger('submit')
    await flushPromises()
    expect(wrapper.get('[data-test="client-share-problem"]').text()).toContain('10 links')
    expect(wrapper.find('[data-test="share-form"]').exists()).toBe(true)
  })

  it('says so when a save fails, and keeps the form', async () => {
    answer = (method) => {
      if (method === 'GET') return JSON.stringify({ links: [] })
      throw new ApiError('retryable', 'boom', 500)
    }
    const wrapper = await mountCard()
    await wrapper.get('[data-test="client-share-new"]').trigger('click')
    await wrapper.get('[data-test="share-form-label"]').setValue('Accounting')
    await wrapper.get('[data-test="share-form"]').trigger('submit')
    await flushPromises()
    expect(wrapper.get('[data-test="client-share-problem"]').text()).toBe(
      'Could not save that. Please try again.',
    )
    expect(wrapper.find('[data-test="share-form"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="share-link"]').exists()).toBe(false)
  })

  it('makes one link when "Create link" is pressed twice in a row', async () => {
    const wrapper = await mountCard()
    await wrapper.get('[data-test="client-share-new"]').trigger('click')
    await wrapper.get('[data-test="share-form-label"]').setValue('Twice')
    const form = wrapper.get('[data-test="share-form"]')
    void form.trigger('submit')
    void form.trigger('submit')
    await flushPromises()
    expect(sent.filter((s) => s.method === 'POST')).toHaveLength(1)
    expect(wrapper.findAll('[data-test="share-link"]')).toHaveLength(1)
  })

  it('drops the error of a failed save when the form is closed', async () => {
    answer = (method) => {
      if (method === 'GET') return JSON.stringify({ links: [] })
      throw new ApiError('retryable', 'boom', 500)
    }
    const wrapper = await mountCard()
    await wrapper.get('[data-test="client-share-new"]').trigger('click')
    await wrapper.get('[data-test="share-form-label"]').setValue('Accounting')
    await wrapper.get('[data-test="share-form"]').trigger('submit')
    await flushPromises()
    expect(wrapper.find('[data-test="client-share-problem"]').exists()).toBe(true)
    await wrapper.get('[data-test="share-form-cancel"]').trigger('click')
    expect(wrapper.find('[data-test="client-share-problem"]').exists()).toBe(false)
  })

  it('shows that it is loading again after "Try again"', async () => {
    answer = () => {
      throw new ApiError('retryable', 'boom', 500)
    }
    const wrapper = await mountCard()
    expect(wrapper.find('[data-test="client-share-error"]').exists()).toBe(true)
    answer = serverWith([row()])
    await wrapper.get('[data-test="client-share-retry"]').trigger('click')
    expect(wrapper.find('[data-test="client-share-error"]').exists()).toBe(false)
    expect(wrapper.text()).toContain(i18n.global.t('common.loading'))
    await flushPromises()
    expect(wrapper.find('[data-test="share-link"]').exists()).toBe(true)
  })

  it('names the plan on a plan without share links', async () => {
    answer = () => {
      throw new ApiError('refused', 'paid plan', 402)
    }
    const wrapper = await mountCard()
    expect(wrapper.find('[data-test="client-share-paid-plan"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="client-share-new"]').exists()).toBe(false)
  })
})
