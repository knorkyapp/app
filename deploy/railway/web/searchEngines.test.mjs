// @vitest-environment node
// The hosted web app stays out of search results. Its pages are private (a
// signed-in app or the demo), and its server answers every path with the app,
// so a search engine that follows a link would list empty shells under
// made-up addresses. The website is what people should find.
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'

const caddyfile = readFileSync(new URL('./Caddyfile', import.meta.url), 'utf8')
const robots = readFileSync(new URL('../../../public/robots.txt', import.meta.url), 'utf8')

/** The headers the server sends with every answer: the first `header { }` block. */
function headersForEveryAnswer(text) {
  const block = text.match(/^\s*header\s*\{([^}]*)\}/m)
  return block ? block[1] : ''
}

describe('the web app and search engines', () => {
  it('tells search engines not to list any page', () => {
    expect(headersForEveryAnswer(caddyfile)).toMatch(/^\s*X-Robots-Tag\s+"noindex, nofollow"\s*$/m)
  })

  it('serves a real robots.txt that lets them visit, so they see the noindex', () => {
    // A page they may not visit can stay listed: they never read its noindex.
    expect(robots).toMatch(/^User-agent: \*$/m)
    expect(robots).not.toMatch(/^Disallow:\s*\/\s*$/m)
  })
})
