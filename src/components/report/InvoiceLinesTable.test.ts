import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import InvoiceLinesTable from './InvoiceLinesTable.vue'
import type { LexwareLineItem } from '@/integrations/lexware/types'
import { __resetIsPhone, PHONE_MAX_WIDTH } from '@/composables/useIsPhone'

const items: LexwareLineItem[] = [
  {
    type: 'custom',
    name: 'Design review',
    quantity: 1.5,
    unitName: 'hour',
    unitPrice: { currency: 'EUR', netAmount: 95, taxRatePercentage: 19 },
  },
]

function setup() {
  return mount(InvoiceLinesTable, { props: { items, totalCents: 14250, currency: 'EUR' } })
}

const headings = (wrapper: ReturnType<typeof setup>) =>
  wrapper.findAll('thead th').map((th) => th.text())

describe('InvoiceLinesTable', () => {
  beforeEach(() => setActivePinia(createPinia()))

  it('shows the hours and the rate in columns of their own', () => {
    const wrapper = setup()
    expect(headings(wrapper)).toEqual(['Task', 'Hours', 'Rate', 'Net'])
    expect(wrapper.find('[data-test="invoice-line-calc"]').exists()).toBe(false)
    expect(wrapper.get('tfoot th').attributes('colspan')).toBe('3')
  })

  describe('on a phone', () => {
    beforeEach(() => {
      vi.stubGlobal(
        'matchMedia',
        vi.fn((query: string) => ({
          matches: query === `(max-width: ${PHONE_MAX_WIDTH}px)`,
          addEventListener: () => {},
          removeEventListener: () => {},
        })),
      )
      __resetIsPhone()
    })
    afterEach(() => {
      vi.unstubAllGlobals()
      __resetIsPhone()
    })

    // four columns ran past a 320 px screen, and the amount was the one cut off
    it('puts the hours and the rate under the task, keeping the amount on screen', () => {
      const wrapper = setup()
      expect(headings(wrapper)).toEqual(['Task', 'Net'])
      expect(wrapper.get('[data-test="invoice-line-calc"]').text()).toBe('1.50 h × €95.00')
      expect(wrapper.get('tfoot th').attributes('colspan')).toBe('1')
      expect(wrapper.get('[data-test="invoice-total"]').text()).toBe('€142.50')
    })
  })
})
