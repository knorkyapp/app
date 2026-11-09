import { describe, it, expect, beforeEach, vi } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { useViewStore } from '@/stores/view'
import { cleanUpAfterEach, mountAttached, settle } from '../ui/dialogTesting'
import { FREE, planWith } from './planTesting'
import PlanUpgradeDialog from './PlanUpgradeDialog.vue'
import PlanOverLimitDialog from './PlanOverLimitDialog.vue'
import PlanReadOnlyNotice from './PlanReadOnlyNotice.vue'

vi.mock('@/utils/openExternal', () => ({ openExternal: vi.fn() }))
vi.mock('@/utils/settingsPersistence', () => ({
  settingsPersistence: { get: async () => null, set: async () => {} },
}))

cleanUpAfterEach()

const find = (test: string) => document.querySelector<HTMLElement>(`[data-test="${test}"]`)

describe('the plan windows', () => {
  beforeEach(() => setActivePinia(createPinia()))

  it('"I\'ve upgraded" stays open while the limits are the same, compared by value', async () => {
    const plan = planWith(FREE)
    // a fresh answer: a new object holding the same Free limits
    plan.check = vi.fn(async () => {
      plan.cached = {
        subject: 'u1',
        answer: {
          ...plan.cached!.answer,
          capabilities: { ...plan.cached!.answer.capabilities, limits: { ...FREE } },
        },
      }
      return plan.cached.answer
    })
    const wrapper = mountAttached(PlanUpgradeDialog, { props: { reason: 'workspace' } })
    await settle()
    find('plan-upgraded')!.click()
    await settle()
    expect(wrapper.emitted('close')).toBeFalsy()
    expect(document.body.textContent).toContain('Your plan has not changed yet')
  })

  it('names the task limit', async () => {
    planWith({ ...FREE, tasks: 50 })
    mountAttached(PlanUpgradeDialog, { props: { reason: 'task' } })
    await settle()
    expect(find('plan-upgrade')!.textContent).toContain('50 tasks')
  })

  it('says so when the sync cannot start after an upgrade', async () => {
    const plan = planWith(FREE)
    plan.retryBlockedUpload = vi.fn(async () => {
      throw new Error('offline')
    })
    mountAttached(PlanOverLimitDialog, { props: { kinds: ['workspace'] } })
    await settle()
    find('plan-over-upgraded')!.click()
    await settle()
    expect(find('plan-over-failed')!.textContent).toContain('offline')
  })

  it('says so when the plan could not be read, and tries again', async () => {
    const plan = planWith(FREE)
    plan.retryBlockedUpload = vi.fn(async () => false) // still not read
    mountAttached(PlanOverLimitDialog, { props: { kinds: [] } })
    await settle()
    expect(find('plan-over-unread')!.textContent).toContain('Could not read your plan')
    expect(find('plan-over-upgraded')).toBeNull()

    find('plan-over-retry')!.click()
    await settle()
    expect(plan.retryBlockedUpload).toHaveBeenCalledOnce()
    expect(find('plan-over-unread')).not.toBeNull()
    expect(document.body.textContent).not.toContain('Your plan has not changed yet')
  })

  it('marks a project without a client as read-only', async () => {
    planWith(FREE)
    const view = useViewStore()
    view.selectedLooseProjectId = 'p-new'
    const wrapper = mountAttached(PlanReadOnlyNotice)
    await flushPromises()
    expect(wrapper.find('[data-test="plan-read-only"]').exists()).toBe(true)
    view.selectedLooseProjectId = 'p-old'
    await flushPromises()
    expect(wrapper.find('[data-test="plan-read-only"]').exists()).toBe(false)
  })

  it("marks a task's project when given one", async () => {
    planWith(FREE)
    const wrapper = mountAttached(PlanReadOnlyNotice, { props: { projectId: 'p-new' } })
    await flushPromises()
    expect(wrapper.find('[data-test="plan-read-only"]').exists()).toBe(true)
  })
})
