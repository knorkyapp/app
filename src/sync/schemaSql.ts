import SCHEMA from '@/storage/schema.sql?raw'

/**
 * `schema.sql` as single statements, for a connection that runs one at a time.
 * Comments go first, so a `;` inside one cannot split a statement; the file
 * holds only tables and indexes, no triggers or string literals with `;`.
 */
export function schemaStatements(sql: string = SCHEMA): string[] {
  return sql
    .replace(/--[^\n]*/g, '')
    .split(';')
    .map((s) => s.trim())
    .filter((s) => s.length > 0)
}
