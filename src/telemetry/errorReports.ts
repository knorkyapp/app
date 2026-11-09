import type { App } from 'vue'
import { createLogger } from '@/utils/log'
import { telemetry, type Telemetry } from './telemetry'
import { isPlanLimitError } from '@/capabilities/planLimitError'

const log = createLogger('app')

type Reporter = Pick<Telemetry, 'reportError'>

/**
 * Errors nothing else caught: thrown outside Vue, or a rejected promise that
 * nobody awaited. Installed before anything else starts, so a failing start
 * is reported too. Sent only with error reports on (src/telemetry/telemetry.ts).
 */
export function reportUncaughtErrors(target: Reporter = telemetry, win: Window = window): void {
  win.addEventListener('error', (e) => target.reportError(e.error ?? e.message, 'window'))
  win.addEventListener('unhandledrejection', (e) => {
    // the plan stopped a change and its window says why: nothing broke
    if (isPlanLimitError(e.reason)) {
      e.preventDefault()
      return
    }
    target.reportError(e.reason, 'promise')
  })
}

/**
 * Errors thrown in a component: its setup, render, a watcher or an event
 * handler. Vue stops printing them once a handler is set, so this logs them.
 */
export function reportVueErrors(app: App, target: Reporter = telemetry): void {
  app.config.errorHandler = (error, _instance, info) => {
    if (isPlanLimitError(error)) return
    log.error(`uncaught error (${info})`, error)
    target.reportError(error, 'vue')
  }
}
