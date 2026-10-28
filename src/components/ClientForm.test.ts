import { describe, it, expect, beforeEach } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import type { Client } from '@/domain/types'
import ClientForm, { type ClientFormPayload } from './ClientForm.vue'

beforeEach(() => setActivePinia(createPinia()))

function makeClient(overrides: Partial<Client> = {}): Client {
  return {
    id: 'c1',
    workspaceId: 'w1',
    name: 'Acme',
    color: '#3257e8',
    icon: '',
    hourlyRateCents: null,
    currency: 'EUR',
    lexwareContactId: null,
    sevdeskContactId: null,
    easybillCustomerId: null,
    taxType: 'net',
    taxRatePercentage: 19,
    goals: [],
    archived: false,
    createdAt: '',
    updatedAt: '',
    deletedAt: null,
    ...overrides,
  }
}

async function addGoal(w: VueWrapper, label: string, hours: number, index: number) {
  await w.find('[data-test="goal-add"]').trigger('click')
  await w.findAll('[data-test="goal-label-input"]')[index].setValue(label)
  await w.findAll('[data-test="goal-hours-input"]')[index].setValue(hours)
}

describe('ClientForm', () => {
  it('emits an empty goal list when none were added', async () => {
    const w = mount(ClientForm)
    await w.find('[data-test="client-name-input"]').setValue('Acme')
    w.vm.submit()
    expect((w.emitted('submit')?.[0]?.[0] as ClientFormPayload).goals).toEqual([])
  })

  it('converts each goal from hours to minutes', async () => {
    const w = mount(ClientForm)
    await w.find('[data-test="client-name-input"]').setValue('Acme')
    await addGoal(w, 'Minimum', 60, 0)
    await addGoal(w, 'Desired', 80, 1)
    w.vm.submit()
    expect((w.emitted('submit')?.[0]?.[0] as ClientFormPayload).goals).toEqual([
      { label: 'Minimum', minutes: 3600 },
      { label: 'Desired', minutes: 4800 },
    ])
  })

  it('supports a single goal', async () => {
    const w = mount(ClientForm)
    await w.find('[data-test="client-name-input"]').setValue('Acme')
    await addGoal(w, 'Target', 60, 0)
    w.vm.submit()
    expect((w.emitted('submit')?.[0]?.[0] as ClientFormPayload).goals).toHaveLength(1)
  })

  it('supports more than two goals', async () => {
    const w = mount(ClientForm)
    await w.find('[data-test="client-name-input"]').setValue('Acme')
    await addGoal(w, 'a', 40, 0)
    await addGoal(w, 'b', 60, 1)
    await addGoal(w, 'c', 80, 2)
    w.vm.submit()
    expect((w.emitted('submit')?.[0]?.[0] as ClientFormPayload).goals).toHaveLength(3)
  })

  it('removes a goal row', async () => {
    const w = mount(ClientForm)
    await addGoal(w, 'a', 40, 0)
    await addGoal(w, 'b', 60, 1)
    await w.findAll('[data-test="goal-remove"]')[0].trigger('click')
    expect(w.findAll('[data-test="goal-hours-input"]')).toHaveLength(1)
  })

  it('drops a row with no hours rather than saving a zero goal', async () => {
    const w = mount(ClientForm)
    await w.find('[data-test="client-name-input"]').setValue('Acme')
    await addGoal(w, 'real', 60, 0)
    await w.find('[data-test="goal-add"]').trigger('click')
    w.vm.submit()
    expect((w.emitted('submit')?.[0]?.[0] as ClientFormPayload).goals).toHaveLength(1)
  })

  it('blocks saving two goals with the same hours', async () => {
    const w = mount(ClientForm)
    await w.find('[data-test="client-name-input"]').setValue('Acme')
    await addGoal(w, 'a', 60, 0)
    await addGoal(w, 'b', 60, 1)
    expect(w.find('[data-test="goal-error"]').exists()).toBe(true)
    expect(w.emitted('can-save')?.at(-1)?.[0]).toBe(false)
  })

  it('previews the weekly pace of every goal', async () => {
    const w = mount(ClientForm)
    await addGoal(w, 'a', 60, 0)
    expect(w.find('[data-test="goal-weekly-preview"]').text()).toMatch(/13h 5\dm/)
  })

  it('hides Add goal at six goals', async () => {
    const w = mount(ClientForm)
    for (let i = 0; i < 6; i++) await addGoal(w, `g${i}`, 10 * (i + 1), i)
    expect(w.find('[data-test="goal-add"]').exists()).toBe(false)
  })

  it('seeds the rows from an existing client', () => {
    const w = mount(ClientForm, {
      props: {
        initial: makeClient({
          goals: [
            { id: 'g1', clientId: 'c1', label: 'Minimum', minutes: 3600 },
            { id: 'g2', clientId: 'c1', label: 'Desired', minutes: 4800 },
          ],
        }),
      },
    })
    const hours = w.findAll('[data-test="goal-hours-input"]')
    expect(hours).toHaveLength(2)
    expect((hours[0].element as HTMLInputElement).value).toBe('60')
  })

  it('sends existing goals back with their ids on an unrelated edit', async () => {
    // Without the id, a save that touches nothing about the goals still looks
    // like "all new goals" to the repository, and it recreates them.
    const w = mount(ClientForm, {
      props: {
        initial: makeClient({
          goals: [
            { id: 'g1', clientId: 'c1', label: 'Minimum', minutes: 3600 },
            { id: 'g2', clientId: 'c1', label: 'Desired', minutes: 4800 },
          ],
        }),
      },
    })
    await w.find('[data-test="client-name-input"]').setValue('Acme Renamed')
    w.vm.submit()
    const payload = w.emitted('submit')?.[0]?.[0] as ClientFormPayload
    expect(payload.goals).toEqual([
      { id: 'g1', label: 'Minimum', minutes: 3600 },
      { id: 'g2', label: 'Desired', minutes: 4800 },
    ])
  })

  it('sends a goal added in this session back with the id the save assigned it', async () => {
    // The edit page stays on the page after a save, so the same form instance is
    // reused: `initial` is replaced with the saved client, but `goalRows` was built
    // once. Without picking the id up, the second save looks like "a brand-new
    // goal" again and the repository tombstones the row it created for the first
    // one. A test that supplies ids via `initial` from the start cannot see this.
    const w = mount(ClientForm, { props: { initial: makeClient() } })
    await addGoal(w, 'Minimum', 60, 0)

    w.vm.submit()
    const first = w.emitted('submit')?.[0]?.[0] as ClientFormPayload
    expect(first.goals).toEqual([{ label: 'Minimum', minutes: 3600 }])

    // what the store hands back once the save resolves
    await w.setProps({
      initial: makeClient({
        goals: [{ id: 'g-new', clientId: 'c1', label: 'Minimum', minutes: 3600 }],
      }),
    })
    await w.find('[data-test="client-name-input"]').setValue('Acme Renamed')
    w.vm.submit()

    const second = w.emitted('submit')?.[1]?.[0] as ClientFormPayload
    expect(second.goals).toEqual([{ id: 'g-new', label: 'Minimum', minutes: 3600 }])
  })

  it('does not throw away a goal being added when the store reloads underneath', async () => {
    // `initial` is replaced by any store reload, not only by this form's own save.
    // Rebuilding the rows from it would discard the row the user is still typing.
    const w = mount(ClientForm, {
      props: {
        initial: makeClient({
          goals: [{ id: 'g1', clientId: 'c1', label: 'Minimum', minutes: 3600 }],
        }),
      },
    })
    await addGoal(w, 'Stretch', 100, 1)

    await w.setProps({
      initial: makeClient({
        name: 'Acme',
        goals: [{ id: 'g1', clientId: 'c1', label: 'Minimum', minutes: 3600 }],
      }),
    })
    w.vm.submit()

    const payload = w.emitted('submit')?.[0]?.[0] as ClientFormPayload
    expect(payload.goals).toEqual([
      { id: 'g1', label: 'Minimum', minutes: 3600 },
      { label: 'Stretch', minutes: 6000 },
    ])
  })

  it('leaves an untouched client with goals not dirty', () => {
    // The dirty-check compares goals with the id stripped from both sides; if
    // it leaked in, an unchanged client with goals would wedge Save permanently on.
    const w = mount(ClientForm, {
      props: {
        initial: makeClient({
          goals: [
            { id: 'g1', clientId: 'c1', label: 'Minimum', minutes: 3600 },
            { id: 'g2', clientId: 'c1', label: 'Desired', minutes: 4800 },
          ],
        }),
      },
    })
    expect(w.emitted('can-save')?.at(-1)?.[0]).toBe(false)
  })

  it('submits the tax treatment and an unlinked Lexware contact', async () => {
    const w = mount(ClientForm)
    await w.find('[data-test="client-name-input"]').setValue('Acme')
    await w.find('[data-test="client-tax-type"]').setValue('vatfree')
    w.vm.submit()
    const payload = w.emitted('submit')?.[0]?.[0] as ClientFormPayload
    expect(payload.taxType).toBe('vatfree')
    expect(payload.lexwareContactId).toBeNull()
  })

  it('defaults a new client to net 19%', async () => {
    const w = mount(ClientForm)
    await w.find('[data-test="client-name-input"]').setValue('Acme')
    w.vm.submit()
    const payload = w.emitted('submit')?.[0]?.[0] as ClientFormPayload
    expect(payload.taxType).toBe('net')
    expect(payload.taxRatePercentage).toBe(19)
  })

  it('hides the VAT percent field for a vat-free client', async () => {
    const w = mount(ClientForm)
    expect(w.find('[data-test="client-tax-rate"]').exists()).toBe(true)
    await w.find('[data-test="client-tax-type"]').setValue('vatfree')
    expect(w.find('[data-test="client-tax-rate"]').exists()).toBe(false)
  })

  it('keeps the payload numeric when the VAT field is cleared', async () => {
    // `v-model.number` yields '' for a cleared field. Passed through, the
    // client schema rejects it and the whole save is lost with nothing shown.
    const w = mount(ClientForm, { props: { initial: makeClient({ taxRatePercentage: 7 }) } })
    await w.find('[data-test="client-name-input"]').setValue('Acme Inc')
    await w.find('[data-test="client-tax-rate"]').setValue('')
    w.vm.submit()
    const payload = w.emitted('submit')?.[0]?.[0] as ClientFormPayload
    expect(payload.taxRatePercentage).toBe(7)
  })

  it('does not treat a cleared VAT field as an edit', async () => {
    const w = mount(ClientForm, { props: { initial: makeClient({ taxRatePercentage: 19 }) } })
    await w.find('[data-test="client-tax-rate"]').setValue('')
    expect(w.emitted('can-save')?.at(-1)?.[0]).toBe(false)
  })

  it('starts from the stored tax treatment when editing', () => {
    const w = mount(ClientForm, {
      props: {
        initial: makeClient({ taxType: 'gross', taxRatePercentage: 7, lexwareContactId: 'lex-9' }),
      },
    })
    expect((w.find('[data-test="client-tax-type"]').element as HTMLSelectElement).value).toBe(
      'gross',
    )
    expect((w.find('[data-test="client-tax-rate"]').element as HTMLInputElement).value).toBe('7')
  })

  it('reports a new form as dirty after any change, even one that cannot be saved yet', async () => {
    const w = mount(ClientForm)
    expect(w.emitted('dirty')?.at(-1)).toEqual([false])
    await w.find('[data-test="client-rate-input"]').setValue(80)
    expect(w.emitted('dirty')?.at(-1)).toEqual([true])
    expect(w.emitted('can-save')?.at(-1)).toEqual([false]) // still no name
  })

  it('reports an edited client as clean again once the change is undone', async () => {
    const w = mount(ClientForm, { props: { initial: makeClient() } })
    expect(w.emitted('dirty')?.at(-1)).toEqual([false])
    await w.find('[data-test="client-name-input"]').setValue('Acme Ltd')
    expect(w.emitted('dirty')?.at(-1)).toEqual([true])
    await w.find('[data-test="client-name-input"]').setValue('Acme')
    expect(w.emitted('dirty')?.at(-1)).toEqual([false])
  })
})
