import { z } from 'zod'
import { CATALOG_VERSION, COMPONENTS, COMPONENT_TYPES } from './index'
import { MAX_ELEMENTS } from './validateSpec'

/** Zod's export of one props schema, without the per-document keys. */
function propsSchema(schema: z.ZodType): Record<string, unknown> {
  const out = z.toJSONSchema(schema, { target: 'draft-2020-12', io: 'input' }) as Record<
    string,
    unknown
  >
  delete out.$schema
  return out
}

/**
 * The widget spec as JSON Schema (draft 2020-12), for the server to check
 * what an agent sends before it is stored. Each component's props are as
 * strict as the Zod schema they come from.
 *
 * One `if`/`then` per component rather than a `oneOf`: a validator then
 * reports the wrong prop of the component the agent meant, not "matches none
 * of four".
 *
 * Committed as `server/dashboard/widget.schema.json`; a test fails when the
 * two differ (`widgetSchema.test.ts` says how to refresh it).
 */
export function buildWidgetSchema(): Record<string, unknown> {
  const element = {
    type: 'object',
    additionalProperties: false,
    required: ['type', 'props'],
    properties: {
      type: { enum: COMPONENT_TYPES },
      props: { type: 'object' },
      children: { type: 'array', items: { type: 'string', minLength: 1 } },
    },
    allOf: COMPONENT_TYPES.map((type) => {
      const rule = COMPONENTS[type]
      const children =
        rule.children.max === 0
          ? { type: 'array', maxItems: 0 }
          : { type: 'array', minItems: rule.children.min, maxItems: rule.children.max }
      return {
        if: { properties: { type: { const: type } }, required: ['type'] },
        then: {
          properties: { props: propsSchema(rule.props), children },
          ...(rule.children.min > 0 ? { required: ['children'] } : {}),
        },
      }
    }),
  }
  return {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    title: 'Dashboard widget spec',
    description: `Catalog version ${CATALOG_VERSION}. Generated from src/dashboard/catalog; do not edit.`,
    'x-catalog-version': CATALOG_VERSION,
    type: 'object',
    additionalProperties: false,
    required: ['root', 'elements'],
    properties: {
      root: { type: 'string', minLength: 1 },
      elements: {
        type: 'object',
        minProperties: 1,
        maxProperties: MAX_ELEMENTS,
        additionalProperties: element,
      },
    },
  }
}
