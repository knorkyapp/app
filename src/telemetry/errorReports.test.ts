import { describe, it, expect, vi } from 'vitest'
import { createApp, defineComponent } from 'vue'
import { reportUncaughtErrors, reportVueErrors } from './errorReports'
import { PlanLimitError } from '@/capabilities/planLimitError'

describe('error reports', () => {
  it('passes on errors thrown outside Vue and promises nobody awaited', () => {
    const target = { reportError: vi.fn() }
    const win = new EventTarget() as Window
    reportUncaughtErrors(target, win)
    const thrown = new Error('thrown')
    win.dispatchEvent(new ErrorEvent('error', { error: thrown, message: 'thrown' }))
    const rejected = Object.assign(new Event('unhandledrejection'), { reason: 'gone' })
    win.dispatchEvent(rejected)
    expect(target.reportError.mock.calls).toEqual([
      [thrown, 'window'],
      ['gone', 'promise'],
    ])
  })

  it('passes on an error thrown in a component', () => {
    const target = { reportError: vi.fn() }
    const broken = new Error('setup failed')
    const app = createApp(
      defineComponent({
        setup() {
          throw broken
        },
      }),
    )
    reportVueErrors(app, target)
    app.mount(document.createElement('div'))
    expect(target.reportError).toHaveBeenCalledWith(broken, 'vue')
    app.unmount()
  })

  it('passes on nothing for a change the plan stopped: its window says why', () => {
    const target = { reportError: vi.fn() }
    const win = new EventTarget() as Window
    reportUncaughtErrors(target, win)
    const rejected = Object.assign(new Event('unhandledrejection', { cancelable: true }), {
      reason: new PlanLimitError('workspace'),
    })
    win.dispatchEvent(rejected)
    expect(rejected.defaultPrevented).toBe(true)

    const app = createApp(
      defineComponent({
        setup() {
          throw new PlanLimitError('read-only')
        },
      }),
    )
    reportVueErrors(app, target)
    app.mount(document.createElement('div'))
    app.unmount()
    expect(target.reportError).not.toHaveBeenCalled()
  })
})
