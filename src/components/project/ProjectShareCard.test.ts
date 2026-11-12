import { describe, it, expect, beforeEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { i18n } from '@/i18n'
import type { AccountApi } from '@/integrations/accountApi'
import { ApiError } from '@/sync/apiClient'
import ProjectShareCard from './ProjectShareCard.vue'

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

function row(over: Record<string, unknown> = {}) {
  return {
    id: 'l1',
    project_id: 'p1',
    guest_name: 'Anna',
    url: 'https://app.example.test/share#knp_token',
    created_at: '2026-11-01T08:00:00.000Z',
    last_viewed_at: null,
    ...over,
  }
}

/** The server: `links` to list, and a new row echoing the guest's name. */
function serverWith(links: Record<string, unknown>[]): Answer {
  return (method, _path, body) => {
    if (method === 'GET') return JSON.stringify({ links })
    if (method === 'DELETE') return ''
    const { guest_name } = body as { guest_name: string }
    return JSON.stringify(row({ id: 'new', guest_name }))
  }
}

async function mountCard() {
  const wrapper = mount(ProjectShareCard, { props: { projectId: 'p1' }, attachTo: document.body })
  await flushPromises()
  return wrapper
}

const names = (wrapper: ReturnType<typeof mount>) =>
  wrapper.findAll('[data-test="guest-link-name"]').map((n) => n.text())

describe('ProjectShareCard', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    sent.length = 0
    signedIn = true
    i18n.global.locale.value = 'en'
    answer = serverWith([row(), row({ id: 'l2', project_id: 'other', guest_name: 'Elsewhere' })])
  })

  it('lists only this project’s guest links, with their addresses', async () => {
    const wrapper = await mountCard()
    expect(names(wrapper)).toEqual(['Anna'])
    expect(wrapper.get('[data-test="guest-link-url"]').text()).toContain('#knp_token')
    wrapper.unmount()
  })

  it('makes a link for the named guest, with the field named in the owner’s language', async () => {
    i18n.global.locale.value = 'de'
    const wrapper = await mountCard()
    const create = wrapper.get('[data-test="project-share-create"]')
    expect((create.element as HTMLButtonElement).disabled).toBe(true)
    await wrapper.get('[data-test="project-share-guest"]').setValue('  Ben ')
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    const post = sent.find((s) => s.method === 'POST')!
    expect(post.path).toBe('/account/project-share-links')
    expect(post.body).toEqual({ project_id: 'p1', guest_name: 'Ben', field_label: 'Autor' })
    expect(names(wrapper)).toEqual(['Anna', 'Ben'])
    wrapper.unmount()
  })

  it('turns a link off after asking', async () => {
    const wrapper = await mountCard()
    await wrapper.get('[data-test="guest-link-revoke"]').trigger('click')
    await flushPromises()
    const confirm = document.querySelector<HTMLButtonElement>('[data-test="confirm-ok"]')
    expect(document.body.textContent).toContain('The link for Anna stops working')
    confirm!.click()
    await flushPromises()
    expect(sent.some((s) => s.method === 'DELETE' && s.path.endsWith('/l1'))).toBe(true)
    expect(names(wrapper)).toEqual([])
    wrapper.unmount()
  })

  it('says when the plan has no share links', async () => {
    answer = () => {
      throw new ApiError('refused', 'needs a paid plan', 402)
    }
    const wrapper = await mountCard()
    expect(wrapper.find('[data-test="project-share-paid-plan"]').exists()).toBe(true)
    wrapper.unmount()
  })

  it('shows nothing when signed out', async () => {
    signedIn = false
    const wrapper = await mountCard()
    expect(wrapper.find('[data-test="project-share"]').exists()).toBe(false)
    expect(sent).toEqual([])
    wrapper.unmount()
  })
})
