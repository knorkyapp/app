import { z } from 'zod'
import { COMPONENTS, type ComponentType } from './index'

/** A json-render spec as the dashboard stores it: a flat map of elements. */
export interface WidgetSpec {
  root: string
  elements: Record<string, WidgetElement>
}

export interface WidgetElement {
  type: string
  props: Record<string, unknown>
  children?: string[]
}

/** One problem, at a JSON Pointer into the spec, worded for the agent to fix. */
export interface SpecIssue {
  path: string
  message: string
}

export type SpecCheck = { ok: true; spec: WidgetSpec } | { ok: false; issues: SpecIssue[] }

export const MAX_ELEMENTS = 30
export const MAX_SPEC_BYTES = 32_000

// json-render features the dashboard does not take in v1: data comes from the
// components' own sources, never from a state store the spec could fill with
// made-up numbers, and nothing in a widget acts or links anywhere.
const ELEMENT_KEYS = new Set(['type', 'props', 'children'])
const SPEC_KEYS = new Set(['root', 'elements'])

const pointer = (parts: readonly PropertyKey[]): string =>
  '/' + parts.map((p) => String(p).replace(/~/g, '~0').replace(/\//g, '~1')).join('/')

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

function checkElement(key: string, raw: unknown, issues: SpecIssue[]): void {
  const at = (...rest: PropertyKey[]) => pointer(['elements', key, ...rest])
  if (!isRecord(raw)) {
    issues.push({ path: at(), message: 'must be an object with type and props' })
    return
  }
  for (const k of Object.keys(raw)) {
    if (!ELEMENT_KEYS.has(k)) issues.push({ path: at(k), message: `"${k}" is not supported` })
  }
  const rule = COMPONENTS[raw.type as ComponentType]
  if (!rule) {
    const known = Object.keys(COMPONENTS).join(', ')
    issues.push({ path: at('type'), message: `unknown component; one of ${known}` })
    return
  }
  const parsed = rule.props.safeParse(raw.props ?? {})
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      issues.push({ path: at('props', ...issue.path), message: issue.message })
    }
  }
  const children = raw.children ?? []
  if (!Array.isArray(children) || children.some((c) => typeof c !== 'string')) {
    issues.push({ path: at('children'), message: 'must be a list of element keys' })
    return
  }
  const { min, max } = rule.children
  if (children.length < min || children.length > max) {
    const want = max === 0 ? 'no children' : `${min} to ${max} children`
    issues.push({ path: at('children'), message: `${raw.type} takes ${want}` })
  }
}

/** Every element reachable from the root exactly once: a tree, no orphans. */
function checkTree(spec: WidgetSpec, issues: SpecIssue[]): void {
  const seen = new Set<string>()
  const walk = (key: string, path: PropertyKey[]): void => {
    if (!(key in spec.elements)) {
      issues.push({ path: pointer(path), message: `no element "${key}"` })
      return
    }
    if (seen.has(key)) {
      issues.push({ path: pointer(path), message: `"${key}" is used twice` })
      return
    }
    seen.add(key)
    const children = spec.elements[key].children
    if (Array.isArray(children)) {
      children.forEach((c, i) => walk(c, ['elements', key, 'children', i]))
    }
  }
  walk(spec.root, ['root'])
  for (const key of Object.keys(spec.elements)) {
    if (!seen.has(key)) {
      issues.push({ path: pointer(['elements', key]), message: 'not reachable from root' })
    }
  }
}

/**
 * Check a widget's spec against the catalog, strictly. The server runs the
 * same rules through the exported JSON Schema; this one also checks the
 * tree, and is what the dashboard trusts before it renders anything.
 */
export function validateSpec(raw: unknown): SpecCheck {
  const issues: SpecIssue[] = []
  if (!isRecord(raw)) return { ok: false, issues: [{ path: '', message: 'must be an object' }] }
  if (JSON.stringify(raw).length > MAX_SPEC_BYTES) {
    return { ok: false, issues: [{ path: '', message: `larger than ${MAX_SPEC_BYTES} bytes` }] }
  }
  for (const k of Object.keys(raw)) {
    if (!SPEC_KEYS.has(k)) issues.push({ path: pointer([k]), message: `"${k}" is not supported` })
  }
  const shape = z.object({ root: z.string().min(1), elements: z.record(z.string(), z.unknown()) })
  const top = shape.safeParse(raw)
  if (!top.success) {
    for (const issue of top.error.issues) {
      issues.push({ path: pointer(issue.path), message: issue.message })
    }
    return { ok: false, issues }
  }
  const keys = Object.keys(top.data.elements)
  if (keys.length > MAX_ELEMENTS) {
    issues.push({ path: '/elements', message: `at most ${MAX_ELEMENTS} elements` })
  }
  for (const key of keys) checkElement(key, top.data.elements[key], issues)
  if (issues.length === 0) checkTree(raw as unknown as WidgetSpec, issues)
  return issues.length ? { ok: false, issues } : { ok: true, spec: raw as unknown as WidgetSpec }
}
