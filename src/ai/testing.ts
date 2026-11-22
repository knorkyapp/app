import type { MockLanguageModelV4 } from 'ai/test'
import type { Widget } from '@/dashboard/widget'
import type { IdLookups, WidgetStore } from './widgetTools'

// Fakes for the chat's tests: a widget store in memory, and the answers a
// scripted model gives, step by step.

type LanguageModelV4GenerateResult = Awaited<ReturnType<MockLanguageModelV4['doGenerate']>>

const USAGE: LanguageModelV4GenerateResult['usage'] = {
  inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 1, text: 1, reasoning: 0 },
}

/** A model step that calls one tool with `input`. */
export function toolCallStep(
  toolName: string,
  input: unknown,
  id = toolName,
): LanguageModelV4GenerateResult {
  return {
    content: [{ type: 'tool-call', toolCallId: id, toolName, input: JSON.stringify(input) }],
    finishReason: { unified: 'tool-calls', raw: 'tool_use' },
    usage: USAGE,
    warnings: [],
  }
}

/** A model step that answers with text and stops. */
export function textStep(text: string): LanguageModelV4GenerateResult {
  return {
    content: [{ type: 'text', text }],
    finishReason: { unified: 'stop', raw: 'end_turn' },
    usage: USAGE,
    warnings: [],
  }
}

/** A widget store in memory; `widgets` is what it holds now. */
export function memoryWidgetStore(initial: Widget[] = []): WidgetStore & { widgets: Widget[] } {
  let n = 0
  const store = {
    widgets: [...initial],
    async list() {
      return store.widgets
    },
    async create(widget: Omit<Widget, 'id'>) {
      const created = { ...widget, id: `w${++n}` }
      store.widgets = [...store.widgets, created]
      return created
    },
    async update(id: string, patch: Partial<Widget>) {
      store.widgets = store.widgets.map((w) => (w.id === id ? { ...w, ...patch } : w))
    },
    async remove(id: string) {
      store.widgets = store.widgets.filter((w) => w.id !== id)
    },
  }
  return store
}

export const NO_LOOKUPS: IdLookups = { clients: [], projects: [], tags: [] }

/** A valid one-element spec: a bar chart of hours per month. */
export const CHART_SPEC = {
  root: 'c',
  elements: {
    c: {
      type: 'Chart',
      props: {
        kind: 'bar',
        measure: 'hours',
        source: { kind: 'report', range: 'thisYear', groupBy: ['month'] },
      },
    },
  },
}
