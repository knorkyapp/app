import { describe, it, expect, afterEach } from 'vitest'
import { enableAutoUnmount } from '@vue/test-utils'
import { mountAttached } from '@/components/ui/dialogTesting'
import TaskTransportLane from './TaskTransportLane.vue'

enableAutoUnmount(afterEach)

describe('TaskTransportLane', () => {
  it('is named for what it does, by its aria-label and not by a title', () => {
    const start = mountAttached(TaskTransportLane, { props: { running: false, title: 'Build' } })
    expect(start.get('button').attributes('aria-label')).toBe('Start timer for Build')
    expect(start.find('[title]').exists()).toBe(false)

    const stop = mountAttached(TaskTransportLane, { props: { running: true, title: 'Build' } })
    expect(stop.get('button').attributes('aria-label')).toBe('Stop timer for Build')
    expect(stop.find('[title]').exists()).toBe(false)
  })

  it('puts the parent’s attributes on the button, not on the tooltip around it', async () => {
    const wrapper = mountAttached(TaskTransportLane, {
      props: { running: false, title: 'Build' },
      attrs: { 'data-test': 'player-toggle' },
    })
    await wrapper.get('[data-test="player-toggle"]').trigger('click')
    expect(wrapper.emitted('start')).toHaveLength(1)
    expect(wrapper.get('button').attributes('data-test')).toBe('player-toggle')
  })
})
