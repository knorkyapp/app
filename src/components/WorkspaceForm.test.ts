import { describe, it, expect, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import WorkspaceForm from './WorkspaceForm.vue'
import type { Workspace } from '@/domain/types'

const platform = vi.hoisted(() => ({ windows: false }))
vi.mock('@/utils/desktopPlatform', () => ({ isWindowsDesktop: () => platform.windows }))

const BOX_WORKSPACE: Workspace = {
  id: 'w1',
  name: 'Private',
  color: '#3257e8',
  icon: '',
  organizationId: null,
  hourlyRateCents: null,
  currency: 'EUR',
  sortOrder: 0,
  notInDailyTotal: false,
  archived: false,
  createdAt: '',
  updatedAt: '',
  deletedAt: null,
}

describe('WorkspaceForm', () => {
  it('saves turning "include in daily total" off, which alone is a change worth saving', async () => {
    const wrapper = mount(WorkspaceForm, { props: { initial: BOX_WORKSPACE } })
    expect(wrapper.emitted('can-save')?.at(-1)).toEqual([false])

    const box = wrapper.find('[data-test="in-daily-total"]')
    expect((box.element as HTMLInputElement).checked).toBe(true)
    await box.setValue(false)
    expect(wrapper.emitted('can-save')?.at(-1)).toEqual([true])

    await wrapper.find('form').trigger('submit')
    expect(wrapper.emitted('submit')?.[0]?.[0]).toMatchObject({ notInDailyTotal: true })
  })

  it('shows a workspace already left out as not ticked', () => {
    const wrapper = mount(WorkspaceForm, {
      props: { initial: { ...BOX_WORKSPACE, notInDailyTotal: true } },
    })
    const box = wrapper.find('[data-test="in-daily-total"]').element as HTMLInputElement
    expect(box.checked).toBe(false)
  })

  it('offers the emoji button only where a system panel can open', () => {
    expect(mount(WorkspaceForm).find('[data-test="emoji-pick"]').exists()).toBe(false)
    platform.windows = true
    expect(mount(WorkspaceForm).find('[data-test="emoji-pick"]').exists()).toBe(true)
    platform.windows = false
  })

  it('blocks saving until a name is entered', async () => {
    const wrapper = mount(WorkspaceForm)
    expect(wrapper.emitted('can-save')?.at(-1)?.[0]).toBe(false)
    await wrapper.find('[data-test="workspace-name-input"]').setValue('Acme')
    expect(wrapper.emitted('can-save')?.at(-1)?.[0]).toBe(true)
  })

  it('emits the normalized payload on submit', async () => {
    const wrapper = mount(WorkspaceForm)
    await wrapper.find('[data-test="workspace-name-input"]').setValue('  Acme  ')
    await wrapper.find('[data-test="workspace-icon-input"]').setValue('🏢')
    await wrapper.find('[data-test="workspace-rate-input"]').setValue(45)
    await wrapper.find('[data-test="workspace-currency-input"]').setValue('usd')
    wrapper.vm.submit()
    const payload = wrapper.emitted('submit')?.[0]?.[0] as Record<string, unknown>
    expect(payload).toEqual({
      name: 'Acme',
      color: '#3257e8',
      icon: '🏢',
      hourlyRateCents: 4500,
      currency: 'USD',
      notInDailyTotal: false,
    })
  })

  it('previews a workspace without an icon by its first letter', async () => {
    const wrapper = mount(WorkspaceForm)
    await wrapper.find('[data-test="workspace-name-input"]').setValue('acme')
    expect(wrapper.find('.preview-dot').text()).toBe('A')
  })

  it('offers every preset colour', () => {
    expect(mount(WorkspaceForm).findAll('[data-test^="color-#"]')).toHaveLength(8)
  })

  it('selecting a preset color updates the payload', async () => {
    const wrapper = mount(WorkspaceForm)
    await wrapper.find('[data-test="workspace-name-input"]').setValue('Acme')
    await wrapper.find('[data-test="color-#1f9d57"]').trigger('click')
    wrapper.vm.submit()
    const payload = wrapper.emitted('submit')?.[0]?.[0] as Record<string, unknown>
    expect(payload.color).toBe('#1f9d57')
  })

  it('for an existing workspace, requires at least one changed field to enable saving', async () => {
    const wrapper = mount(WorkspaceForm, {
      props: {
        initial: {
          id: 'w1',
          name: 'Acme',
          color: '#3257e8',
          icon: '🏢',
          organizationId: null,
          hourlyRateCents: null,
          currency: 'EUR',
          sortOrder: 0,
          notInDailyTotal: false,
          archived: false,
          createdAt: '',
          updatedAt: '',
          deletedAt: null,
        },
      },
    })
    expect(wrapper.emitted('can-save')?.at(-1)?.[0]).toBe(false)
    await wrapper.find('[data-test="workspace-name-input"]').setValue('Acme Inc')
    expect(wrapper.emitted('can-save')?.at(-1)?.[0]).toBe(true)
  })
})
