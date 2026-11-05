// The desktop download should stay small. Past these sizes the release
// workflow warns (it does not stop the release).
const MB = 1024 * 1024

export const LIMITS = { installer: 10 * MB, app: 30 * MB }
// An AppImage carries the web view and its libraries, which Windows already has.
export const LINUX_LIMITS = { installer: 120 * MB, app: 30 * MB }
const NAMES = { installer: 'The installer', app: 'The app' }

const mb = (bytes) => `${Math.round((bytes / MB) * 10) / 10} MB`

/** One sentence per file that is too big or missing; sizes in bytes, null when not found. */
export function sizeWarnings(sizes, limits = LIMITS) {
  return Object.entries(limits).flatMap(([key, limit]) => {
    const size = sizes[key]
    if (size == null) return [`${NAMES[key]} was not found, so its size was not checked.`]
    return size > limit ? [`${NAMES[key]} is ${mb(size)}, more than ${mb(limit)}.`] : []
  })
}
