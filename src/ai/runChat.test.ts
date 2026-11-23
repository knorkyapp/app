// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { MockLanguageModelV4 } from 'ai/test'
import { runChatTurn } from './runChat'
import { CHART_SPEC, memoryWidgetStore, NO_LOOKUPS, textStep, toolCallStep } from './testing'
import { widgetTools, type WidgetChange } from './widgetTools'
import { CATALOG_VERSION } from '@/dashboard/catalog'

const BROKEN = {
  root: 'c',
  elements: {
    c: { ...CHART_SPEC.elements.c, props: { ...CHART_SPEC.elements.c.props, kind: 'donut' } },
  },
}

describe('runChatTurn', () => {
  it('lets the model fix a refused spec, stores it once, and keeps the history', async () => {
    const model = new MockLanguageModelV4({
      doGenerate: [
        toolCallStep('create_widget', { title: 'Hours', spec: BROKEN }, 'a'),
        toolCallStep('create_widget', { title: 'Hours', spec: CHART_SPEC }, 'b'),
        textStep('Added a chart of your hours.'),
      ],
    })
    const store = memoryWidgetStore()
    const changes: WidgetChange[] = []

    const turn = await runChatTurn({
      model,
      system: 'test',
      history: [],
      question: 'Chart my hours',
      tools: widgetTools(
        store,
        () => NO_LOOKUPS,
        (c) => changes.push(c),
      ),
    })

    expect(turn.text).toBe('Added a chart of your hours.')
    expect(store.widgets).toHaveLength(1)
    expect(store.widgets[0]).toMatchObject({
      title: 'Hours',
      spec: CHART_SPEC,
      catalogVersion: CATALOG_VERSION,
    })
    expect(changes).toEqual([{ kind: 'created', id: 'w1', title: 'Hours' }])
    // the second call saw the validator's answer to the first, at its pointer
    const secondPrompt = JSON.stringify(model.doGenerateCalls[1].prompt)
    expect(secondPrompt).toContain('/elements/c/props/kind')
    // the question and every step are kept for the next turn
    expect(turn.history[0]).toEqual({ role: 'user', content: 'Chart my hours' })
    expect(turn.history.length).toBeGreaterThan(3)
  })

  it('sends the earlier turns with the next question', async () => {
    const model = new MockLanguageModelV4({ doGenerate: [textStep('Sure.')] })
    await runChatTurn({
      model,
      system: 'test',
      history: [
        { role: 'user', content: 'Hello' },
        { role: 'assistant', content: 'Hi' },
      ],
      question: 'Again',
      tools: {},
    })
    const prompt = JSON.stringify(model.doGenerateCalls[0].prompt)
    expect(prompt).toContain('Hello')
    expect(prompt).toContain('Again')
  })
})
