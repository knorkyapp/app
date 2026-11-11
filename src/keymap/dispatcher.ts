import { runCommand, type Command } from './commands'
import { evaluateWhen, type KeymapContext } from './context'
import { formatBindingText } from './format'
import type { ResolvedBinding } from './resolve'
import { eventCandidates, formatKeys, hasModifier, matchStroke } from './stroke'

export interface DispatcherDeps {
  getBindings(): ResolvedBinding[]
  getCommand(id: string): Command | undefined
  readContext(): KeymapContext
  isMac: boolean
  onPendingChange?(text: string | null): void
  /** chord timeout, default 1000ms */
  timeoutMs?: number
  /** while true, every keydown passes through untouched (e.g. the Settings
   *  recorder is capturing a stroke and must see it, not the dispatcher) */
  suspended?(): boolean
}

interface Pending {
  depth: number
  candidates: ResolvedBinding[]
  complete: ResolvedBinding[]
  timer: ReturnType<typeof setTimeout>
}

const DEFAULT_TIMEOUT = 1000

export function createDispatcher(deps: DispatcherDeps) {
  const timeoutMs = deps.timeoutMs ?? DEFAULT_TIMEOUT
  let pending: Pending | null = null

  function setPending(next: Pending | null, label: string | null) {
    if (pending) clearTimeout(pending.timer)
    pending = next
    deps.onPendingChange?.(label)
  }

  function cancel() {
    setPending(null, null)
  }

  function run(binding: ResolvedBinding) {
    runCommand(deps.getCommand(binding.command), `${binding.command} (${binding.keys})`)
  }

  /** in-app bindings only; global ones are owned by the OS */
  function usable(b: ResolvedBinding, ctx: KeymapContext): boolean {
    if (b.global) return false
    const command = deps.getCommand(b.command)
    if (!command || command.enabled?.() === false) return false
    if (b.when !== undefined) return evaluateWhen(b.when, ctx)
    // implicit rule: no key acts on the page behind an open dialog. Rests for
    // rebound keys too. The one exception: an `inDialogs` command (opening the
    // palette) while the palette itself is the open dialog, so a repeated
    // Ctrl+K is swallowed rather than reaching the browser.
    if (ctx.modalOpen && !(command.inDialogs && ctx.paletteOnly)) return false
    // implicit rule: an unmodified binding must not fire while typing
    return !(ctx.editing && !hasModifier(b.chord[0]))
  }

  function handleKeydown(e: KeyboardEvent) {
    // e.g. the Settings recorder is capturing a stroke: leave the event untouched
    if (deps.suspended?.()) return

    const candidates = eventCandidates(e)
    if (candidates.length === 0) return // bare modifier

    if (pending && e.key === 'Escape') {
      cancel()
      e.preventDefault()
      e.stopPropagation()
      return
    }

    const ctx = deps.readContext()
    const depth = pending?.depth ?? 0
    const pool = pending ? pending.candidates : deps.getBindings().filter((b) => usable(b, ctx))
    // defensive: only a binding with a stroke left at this depth can match here
    const matched = pool.filter(
      (b) => b.chord[depth] !== undefined && matchStroke(b.chord[depth], candidates, deps.isMac),
    )

    if (matched.length === 0) {
      if (pending) {
        // a failed chord is swallowed rather than leaking a stray keystroke
        cancel()
        e.preventDefault()
        e.stopPropagation()
      }
      return
    }

    const complete = matched.filter((b) => b.chord.length === depth + 1)
    const longer = matched.filter((b) => b.chord.length > depth + 1)

    if (longer.length > 0) {
      const prefix = formatBindingText(formatKeys(longer[0].chord.slice(0, depth + 1)), deps.isMac)
      const timer = setTimeout(() => {
        const last = complete[complete.length - 1]
        setPending(null, null)
        if (last) run(last)
      }, timeoutMs)
      // only bindings with a stroke left can continue; a binding already
      // complete at this depth must not survive into the next stroke's pool
      setPending({ depth: depth + 1, candidates: longer, complete, timer }, prefix)
      e.preventDefault()
      e.stopPropagation()
      return
    }

    // only clear/notify when a chord was actually pending
    if (pending) setPending(null, null)
    e.preventDefault()
    e.stopPropagation()
    run(complete[complete.length - 1]) // last match wins: the user layer
  }

  return { handleKeydown, cancel }
}

/** Attach the dispatcher to a window; returns the uninstall function. */
export function installDispatcher(target: Window, deps: DispatcherDeps): () => void {
  const dispatcher = createDispatcher(deps)
  const listener = (e: Event) => dispatcher.handleKeydown(e as KeyboardEvent)
  target.addEventListener('keydown', listener, true)
  return () => {
    dispatcher.cancel()
    target.removeEventListener('keydown', listener, true)
  }
}
