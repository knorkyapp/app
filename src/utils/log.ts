import { isTauri } from '@/storage'

/**
 * The web app's logger. Every message goes through here, never bare
 * `console.*` (ESLint's `no-console` refuses it).
 *
 *   const log = createLogger('sync')
 *   log.error('could not take over', err)   // console: "sync: could not take over" err
 *
 * - **Console:** always, so the browser's dev tools show it. Development shows
 *   every level; a production build leaves out `debug`.
 * - **Desktop:** also to `tauri-plugin-log`, the same log file the Rust side
 *   writes, so a user's report can include what went wrong.
 *
 * Never log a secret: no token, key, password, or a whole API response that
 * may carry one. Log what failed and the error, not the request.
 */

export type LogLevel = 'debug' | 'info' | 'warn' | 'error'

export interface Logger {
  debug(message: string, ...details: unknown[]): void
  info(message: string, ...details: unknown[]): void
  warn(message: string, ...details: unknown[]): void
  error(message: string, ...details: unknown[]): void
}

const RANK: Record<LogLevel, number> = { debug: 0, info: 1, warn: 2, error: 3 }

/** The lowest level written: everything while developing, no `debug` in a release. */
export const MIN_LEVEL: LogLevel = import.meta.env.DEV ? 'debug' : 'info'

/** One detail as text for the log file: an error with its stack, anything else as JSON. */
export function describe(detail: unknown): string {
  if (detail instanceof Error) return detail.stack ?? `${detail.name}: ${detail.message}`
  if (typeof detail === 'string') return detail
  try {
    return JSON.stringify(detail) ?? String(detail)
  } catch {
    return String(detail)
  }
}

type FileWriter = (level: LogLevel, line: string) => Promise<void>

let fileWriter: Promise<FileWriter | null> | null = null

/** The desktop's log-file writer, loaded once on first use; null in a browser. */
function desktopWriter(): Promise<FileWriter | null> {
  fileWriter ??= isTauri()
    ? import('@tauri-apps/plugin-log').then(
        (plugin) => (level: LogLevel, line: string) => plugin[level](line),
      )
    : Promise.resolve(null)
  return fileWriter
}

/** Test seam: forget the loaded writer, so the next message looks again. */
export function __resetLogWriter(): void {
  fileWriter = null
}

function write(area: string, level: LogLevel, message: string, details: unknown[]): void {
  if (RANK[level] < RANK[MIN_LEVEL]) return
  const head = `${area}: ${message}`
  // eslint-disable-next-line no-console -- the one place the console is written
  console[level](head, ...details)
  void desktopWriter()
    .then((writer) => writer?.(level, [head, ...details.map(describe)].join(' ')))
    // the file is a copy of what the console already shows: losing it must not
    // throw into the caller, nor log again and loop
    .catch(() => {})
}

/** A logger whose messages start with `area`, e.g. `sync` or `keymap`. */
export function createLogger(area: string): Logger {
  return {
    debug: (message, ...details) => write(area, 'debug', message, details),
    info: (message, ...details) => write(area, 'info', message, details),
    warn: (message, ...details) => write(area, 'warn', message, details),
    error: (message, ...details) => write(area, 'error', message, details),
  }
}
