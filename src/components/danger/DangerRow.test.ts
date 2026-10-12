import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import DangerRow from './DangerRow.vue'

describe('DangerRow', () => {
  it('names the action, explains it, and holds its button', () => {
    const row = mount(DangerRow, {
      props: { title: 'Archive', hint: 'Hide this client from the sidebar.' },
      slots: { default: '<button class="danger-btn" data-test="archive">Archive</button>' },
    })
    expect(row.find('strong').text()).toBe('Archive')
    expect(row.find('p').text()).toBe('Hide this client from the sidebar.')
    expect(row.find('[data-test="archive"]').exists()).toBe(true)
  })

  it('leaves out the explanation when there is none', () => {
    const row = mount(DangerRow, { props: { title: 'Delete' } })
    expect(row.find('p').exists()).toBe(false)
  })

  it("takes the page's own test hook and setting id", () => {
    const row = mount(DangerRow, {
      props: { title: 'Rebuild' },
      attrs: { 'data-test': 'rebuild-row', 'data-setting': 'rebuild-db' },
    })
    expect(row.attributes('data-test')).toBe('rebuild-row')
    expect(row.attributes('data-setting')).toBe('rebuild-db')
  })
})
