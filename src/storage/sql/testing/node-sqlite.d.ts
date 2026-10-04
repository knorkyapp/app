// The part of Node's built-in `node:sqlite` the test executor uses. Declared
// here rather than by adding @types/node to the whole program: its globals
// (timers, `process`) would change the types the browser code sees.
declare module 'node:sqlite' {
  type Value = string | number | bigint | null | Uint8Array

  interface StatementSync {
    all(...params: Value[]): Record<string, Value>[]
    run(...params: Value[]): { changes: number | bigint; lastInsertRowid: number | bigint }
    columns(): Array<{ name: string }>
  }

  export class DatabaseSync {
    constructor(path: string)
    exec(sql: string): void
    prepare(sql: string): StatementSync
    readonly isTransaction: boolean
  }
}
