// @vitest-environment node
import { describe, it, expect } from 'vitest'
import SCHEMA from '@/storage/schema.sql?raw'
import { schemaStatements } from './schemaSql'

type Db = {
  exec(sql: string): void
  prepare(sql: string): { all(): unknown[]; run(): unknown }
}
const { DatabaseSync } = (
  globalThis as unknown as {
    process: { getBuiltinModule(id: 'node:sqlite'): { DatabaseSync: new (path: string) => Db } }
  }
).process.getBuiltinModule('node:sqlite')

/**
 * Every table and index with its columns, defaults, keys and indexed columns.
 * Not the stored SQL text: SQLite keeps comments in it, and splitting drops them.
 */
const objects = (db: Db) =>
  db
    .prepare(
      `SELECT m.type, m.name,
         (SELECT json_group_array(json_array(c.name, c.type, c."notnull", c.dflt_value, c.pk))
            FROM pragma_table_info(m.name) c) AS columns,
         (SELECT json_group_array(json_array(f."table", f."from", f."to", f.on_delete))
            FROM pragma_foreign_key_list(m.name) f) AS foreign_keys,
         (SELECT json_group_array(i.name) FROM pragma_index_info(m.name) i) AS indexed
       FROM sqlite_master m WHERE m.name NOT LIKE 'sqlite_%' ORDER BY m.name`,
    )
    .all()

describe('schema.sql as single statements', () => {
  it('builds exactly the database the whole file builds', () => {
    const whole = new DatabaseSync(':memory:')
    whole.exec(SCHEMA)
    const oneByOne = new DatabaseSync(':memory:')
    for (const statement of schemaStatements()) oneByOne.prepare(statement).run()
    expect(objects(oneByOne)).toEqual(objects(whole))
    expect(objects(whole).length).toBeGreaterThan(10)
  })

  it('does not split on a semicolon inside a comment', () => {
    expect(schemaStatements('CREATE TABLE a (x); -- one; two\nCREATE TABLE b (y);')).toEqual([
      'CREATE TABLE a (x)',
      'CREATE TABLE b (y)',
    ])
  })
})
