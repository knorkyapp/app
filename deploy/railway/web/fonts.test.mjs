// @vitest-environment node
// The fonts under /fonts may be loaded from other origins: the sign-in pages
// (Logto, on its own domain) use Iosevka from here. A browser refuses a font
// from another origin without Access-Control-Allow-Origin.
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'

const caddyfile = readFileSync(new URL('./Caddyfile', import.meta.url), 'utf8')

/** The body of the `handle /fonts/* { }` block. */
function fontsBlock(text) {
  const block = text.match(/^\s*handle \/fonts\/\*\s*\{([^}]*)\}/m)
  return block ? block[1] : ''
}

describe('the fonts the web app serves', () => {
  it('lets any origin load them', () => {
    const block = fontsBlock(caddyfile)
    expect(block).toMatch(/^\s*header Access-Control-Allow-Origin \*\s*$/m)
    expect(block).toMatch(/^\s*header Cross-Origin-Resource-Policy cross-origin\s*$/m)
    expect(block).toMatch(/^\s*file_server\s*$/m)
  })
})
