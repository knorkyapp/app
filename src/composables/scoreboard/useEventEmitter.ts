// Tiny event emitter used by useResilientTimer (kept at the import path the
// vendored composable expects). Matches the upstream scoreboard util.

type Handler = (...args: unknown[]) => void

export function useEventEmitter() {
  const events: Record<string, Handler[]> = {}
  const on = (event: string, fn: Handler) => (events[event] ||= []).push(fn)
  const emit = (event: string, ...args: unknown[]) =>
    (events[event] || []).forEach((fn) => fn(...args))
  const off = (event: string, fn: Handler) =>
    events[event] && events[event].splice(events[event].indexOf(fn), 1)
  const once = (event: string, fn: Handler) => {
    const onceFn = (...args: unknown[]) => {
      fn(...args)
      off(event, onceFn)
    }
    on(event, onceFn)
  }

  return { on, off, emit, once }
}
