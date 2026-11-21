// @vitest-environment node
import { describe, expect, it } from 'vitest'
import COMMITTED from '../../../server/dashboard/widget.schema.json?raw'
import { buildWidgetSchema } from './widgetSchema'

// The server checks agents' widgets against this file. It is generated from
// the catalog and committed, because the server's build has no Node.
// After a catalog change, refresh it with:
//   WRITE_WIDGET_SCHEMA=1 pnpm vitest run src/dashboard/catalog/widgetSchema.test.ts
const FILE = 'server/dashboard/widget.schema.json'

interface Node {
  env: Record<string, string | undefined>
  getBuiltinModule(id: 'node:fs'): { writeFileSync(p: string, data: string): void }
}

describe('widget.schema.json', () => {
  it('is what the catalog generates', () => {
    const generated = JSON.stringify(buildWidgetSchema(), null, 2) + '\n'
    const node = (globalThis as unknown as { process: Node }).process
    if (node.env.WRITE_WIDGET_SCHEMA) {
      node.getBuiltinModule('node:fs').writeFileSync(FILE, generated)
      return
    }
    expect(COMMITTED).toBe(generated)
  })
})
