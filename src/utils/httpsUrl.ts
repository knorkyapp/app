/**
 * True for an absolute `https://` address. What a stored issue link must be
 * before it becomes an `href`: anything else (`javascript:`, `data:`, a bare
 * word) never reaches a link. New links are checked when entered
 * (`issueUrl` in `src/domain/schemas.ts`); this also covers stored ones, such
 * as those a backup brought in.
 */
export function isHttpsUrl(value: string | null | undefined): value is string {
  if (!value) return false
  try {
    return new URL(value).protocol === 'https:'
  } catch {
    return false
  }
}
