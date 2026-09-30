/**
 * The badge glyph for an entity: its own icon/prefix when it has one, otherwise
 * the first letter of its name. Shared so the sidebar row and the page header
 * can never disagree about what a client's badge shows.
 */
export function entityGlyph(name: string, icon?: string | null): string {
  return icon?.trim() || name.trim().charAt(0).toUpperCase()
}
