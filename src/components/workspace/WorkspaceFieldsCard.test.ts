import { describe, it, expect, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { i18n } from '@/i18n'
import { createMemoryAdapter, type MemoryRepository } from '@/storage/memoryAdapter'
import { __setRepository } from '@/storage'
import WorkspaceFieldsCard from './WorkspaceFieldsCard.vue'

let repo: MemoryRepository
let workspaceId: string

async function mountCard() {
  const w = mount(WorkspaceFieldsCard, {
    props: { workspaceId },
    global: { plugins: [i18n] },
    attachTo: document.body,
  })
  await flushPromises()
  return w
}

const labels = async () => (await repo.listAllTaskFields()).map((f) => f.label)
const rows = (w: Awaited<ReturnType<typeof mountCard>>) => w.findAll('[data-test="field-row"]')

async function add(w: Awaited<ReturnType<typeof mountCard>>, label: string, type = 'text') {
  await w.find('[data-test="field-add-label"]').setValue(label)
  await w.find('[data-test="field-add-type"]').setValue(type)
  await w.find('[data-test="field-add"]').trigger('click')
  await flushPromises()
}

describe('WorkspaceFieldsCard', () => {
  beforeEach(async () => {
    setActivePinia(createPinia())
    repo = createMemoryAdapter()
    __setRepository(repo)
    workspaceId = (await repo.createWorkspace({ name: 'W', color: '#000000' })).id
    document.body.innerHTML = ''
  })

  it('says what task fields are for while there are none', async () => {
    const w = await mountCard()
    expect(w.find('h2').text()).toBe('Task fields')
    expect(w.find('[data-test="fields-intro"]').text()).toContain('every task in this workspace')
    expect(rows(w)).toHaveLength(0)
  })

  it('refuses a field without a name, and adds one with a name', async () => {
    const w = await mountCard()
    await add(w, '  ')
    expect(w.find('[data-test="field-add-error"]').text()).toBe('Give the field a name.')
    expect(await labels()).toEqual([])
    await add(w, 'Priority', 'select')
    expect((await repo.listAllTaskFields())[0]).toMatchObject({ label: 'Priority', type: 'select' })
    expect(w.find('[data-test="field-add-error"]').exists()).toBe(false)
  })

  it('lists the fields in order, each type by its name', async () => {
    const w = await mountCard()
    await add(w, 'Ticket', 'text')
    await add(w, 'Notes', 'textarea')
    await add(w, 'Priority', 'select')
    expect(rows(w).map((r) => r.find('[data-test="field-type"]').text())).toEqual([
      'Text',
      'Multi-line text',
      'Selection',
    ])
  })

  it('renames a field when its name is left, and keeps the old name for an empty one', async () => {
    const w = await mountCard()
    await add(w, 'Tix')
    const input = rows(w)[0].find('[data-test="field-label"]')
    await input.setValue(' Ticket ')
    await input.trigger('blur')
    await flushPromises()
    expect(await labels()).toEqual(['Ticket'])
    await input.setValue('')
    await input.trigger('blur')
    await flushPromises()
    expect(await labels()).toEqual(['Ticket'])
    expect((input.element as HTMLInputElement).value).toBe('Ticket')
  })

  it('moves fields, and cannot move the first up or the last down', async () => {
    const w = await mountCard()
    await add(w, 'A')
    await add(w, 'B')
    const [first, last] = rows(w)
    expect(first.find('[data-test="field-up"]').attributes('disabled')).toBeDefined()
    expect(last.find('[data-test="field-down"]').attributes('disabled')).toBeDefined()
    await last.find('[data-test="field-up"]').trigger('click')
    await flushPromises()
    expect(await labels()).toEqual(['B', 'A'])
  })

  it('asks before deleting a field, and deletes only on yes', async () => {
    const w = await mountCard()
    await add(w, 'Ticket')
    await rows(w)[0].find('[data-test="field-delete"]').trigger('click')
    expect(document.body.textContent).toContain('Its values are no longer shown on tasks.')
    await w.find('[data-test="confirm-cancel"]').trigger('click')
    expect(await labels()).toEqual(['Ticket'])
    await rows(w)[0].find('[data-test="field-delete"]').trigger('click')
    await w.find('[data-test="confirm-ok"]').trigger('click')
    await flushPromises()
    expect(await labels()).toEqual([])
  })

  it('edits a selection’s options in place', async () => {
    const w = await mountCard()
    await add(w, 'Priority', 'select')
    const row = rows(w)[0]
    await row.find('[data-test="option-new"]').setValue('High')
    await row.find('[data-test="option-add"]').trigger('click')
    await flushPromises()
    const [field] = await repo.listAllTaskFields()
    expect(field.config.options.map((o) => o.label)).toEqual(['High'])
    expect(field.config.options[0].id).toBeTruthy()
  })

  it('stops a field’s or an option’s name at the 60 characters it may have', async () => {
    const w = await mountCard()
    await add(w, 'Priority', 'select')
    await rows(w)[0].find('[data-test="option-new"]').setValue('High')
    await rows(w)[0].find('[data-test="option-add"]').trigger('click')
    await flushPromises()
    for (const sel of ['field-add-label', 'field-label', 'option-label', 'option-new']) {
      expect(w.find(`[data-test="${sel}"]`).attributes('maxlength'), sel).toBe('60')
    }
  })
})
