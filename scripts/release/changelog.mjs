// CHANGELOG.md: what changed in each desktop release, for the people using
// it. Changes collect under "## Unreleased"; `pnpm release` turns that
// section into the new version's, and the release workflow publishes a
// version's notes as the GitHub release's text. Pure functions over the
// file's text; Windows line endings survive.

const UNRELEASED = '## Unreleased'

/** The section under `heading` (up to the next `## `), trimmed; '' when absent. */
function section(text, heading) {
  const lines = text.split(/\r?\n/)
  const start = lines.findIndex((line) => line.trim() === heading)
  if (start < 0) return ''
  const rest = lines.slice(start + 1)
  const end = rest.findIndex((line) => line.startsWith('## '))
  return (end < 0 ? rest : rest.slice(0, end)).join('\n').trim()
}

/** What has changed since the last release. */
export function unreleased(text) {
  return section(text, UNRELEASED)
}

/** One released version's notes. */
export function notesFor(text, version) {
  const lines = text.split(/\r?\n/)
  const heading = lines.find(
    (line) => line.startsWith(`## ${version} `) || line === `## ${version}`,
  )
  return heading ? section(text, heading.trim()) : ''
}

/** Moves the unreleased notes under `## <version> — <date>`, below a new empty Unreleased. */
export function withRelease(text, version, date) {
  const eol = text.includes('\r\n') ? '\r\n' : '\n'
  const lines = text.split(/\r?\n/)
  const at = lines.findIndex((line) => line.trim() === UNRELEASED)
  if (at < 0) throw new Error(`CHANGELOG.md has no "${UNRELEASED}" section`)
  lines.splice(at + 1, 0, '', `## ${version} — ${date}`)
  return lines.join(eol)
}
