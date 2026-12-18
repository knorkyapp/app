import axe from 'axe-core'

/**
 * What axe-core finds wrong in `root`, one line per broken rule. jsdom does no
 * layout, so the rules that need colours or boxes cannot answer here; the
 * browser run (`pnpm audit:phone --states --a11y`) covers them.
 */
export async function axeViolations(root: Element): Promise<string[]> {
  const result = await axe.run(root, {
    rules: { 'color-contrast': { enabled: false }, region: { enabled: false } },
  })
  return result.violations.map(
    (v) => `${v.id}: ${v.help} (${v.nodes.map((n) => n.target.join(' ')).join(', ')})`,
  )
}
