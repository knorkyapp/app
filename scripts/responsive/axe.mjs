// axe-core pass for the responsive audit (--a11y): the WCAG 2.x A/AA rules on
// the page as it is now.
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const RULES = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']
/** Impacts that count as a problem (the others are only listed). */
const BLOCKING = ['critical', 'serious']

/** axe's violations, reduced to what the audit prints. */
export function summarize(violations) {
  return violations.map((v) => ({
    id: v.id,
    impact: v.impact ?? 'minor',
    nodes: v.nodes.length,
    help: v.help,
    targets: v.nodes.map((n) => n.target),
  }))
}

/** Whether a summarized violation fails the audit. */
export const isBlocking = (v) => BLOCKING.includes(v.impact)

/** The dev server's Vue DevTools overlay: a dev-only tool, not part of the app. */
const NOT_THE_APP = ['[id^="__vue-devtools"]']

/** Runs axe in the page; one entry per rule that is broken. */
export async function runAxe(page) {
  await page.addScriptTag({ path: require.resolve('axe-core/axe.min.js') })
  const violations = await page.evaluate(
    async ({ runOnly, exclude }) => {
      // eslint-disable-next-line no-undef
      const result = await axe.run({ exclude: exclude.map((s) => [s]) }, { runOnly })
      return result.violations.map((v) => ({
        id: v.id,
        impact: v.impact,
        help: v.help,
        nodes: v.nodes.map((n) => ({
          target: [
            n.target.join(' '),
            [...n.any, ...n.all, ...n.none].map((c) => c.message).join('; '),
          ]
            .filter(Boolean)
            .join(' -- '),
        })),
      }))
    },
    { runOnly: RULES, exclude: NOT_THE_APP },
  )
  return summarize(violations)
}
