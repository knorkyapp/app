import { describe, it, expect, afterEach } from 'vitest'
import { enableAutoUnmount } from '@vue/test-utils'
import SourceSwitch from './SourceSwitch.vue'
import { mountAttached, settle } from '@/components/ui/dialogTesting'
import { press } from '@/components/ui/menuTesting'

enableAutoUnmount(afterEach)

const mountSwitch = () =>
  mountAttached(SourceSwitch, {
    props: { modelValue: 'linear', configured: { linear: true, github: false } },
  })

describe('SourceSwitch', () => {
  it('is a labelled group of toggle buttons, the selected source checked', () => {
    const w = mountSwitch()
    expect(w.get('[role="group"]').attributes('aria-label')).toBeTruthy()
    const linear = w.get('[data-test="issue-source-linear"]')
    const github = w.get('[data-test="issue-source-github"]')
    expect(linear.attributes('role')).toBeUndefined()
    expect(linear.attributes('aria-pressed')).toBe('true')
    expect(github.attributes('aria-pressed')).toBe('false')
  })

  it('selects a source by click', async () => {
    const w = mountSwitch()
    await w.get('[data-test="issue-source-github"]').trigger('click')
    expect(w.emitted('update:modelValue')).toEqual([['github']])
  })

  it('moves the focus with the arrow keys', async () => {
    const w = mountSwitch()
    await settle() // Reka attaches its key listeners after the first render
    const linear = w.get('[data-test="issue-source-linear"]').element as HTMLElement
    linear.focus()
    press('ArrowRight')
    await settle()
    expect(document.activeElement).toBe(w.get('[data-test="issue-source-github"]').element)
    press('ArrowLeft')
    await settle()
    expect(document.activeElement).toBe(linear)
  })

  it('does not let the selected source be switched off', async () => {
    const w = mountSwitch()
    await w.get('[data-test="issue-source-linear"]').trigger('click')
    expect(w.emitted('update:modelValue')).toBeUndefined()
  })

  it('keeps a source that is not connected selectable and marked', () => {
    const w = mountSwitch()
    expect(w.get('[data-test="issue-source-github"]').attributes('title')).toBeTruthy()
    expect(w.get('[data-test="issue-source-linear"]').attributes('title')).toBeUndefined()
  })
})
