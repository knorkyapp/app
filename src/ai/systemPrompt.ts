import { COMPONENTS, COMPONENT_TYPES } from '@/dashboard/catalog'
import { buildWidgetSchema } from '@/dashboard/catalog/widgetSchema'

/** The language the model answers in, by the app's locale. */
const LANGUAGE: Record<string, string> = { en: 'English', de: 'German' }

/**
 * The model's instructions: what the dashboard is, the catalog with its exact
 * JSON Schema, and the rules. No user data: the model reads that through its
 * tools, so nothing goes to the service that the chat does not need.
 */
export function systemPrompt(today: string, locale: string): string {
  const components = COMPONENT_TYPES.map(
    (type) => `- ${type}: ${COMPONENTS[type].description}`,
  ).join('\n')
  return [
    'You build widgets for the dashboard of a time-tracking app. A widget is a json-render spec',
    "drawn from a fixed catalog. Components fetch their own data from the user's tracked time:",
    'a spec names a range, a filter and a grouping, never numbers. Never invent data.',
    '',
    'Components:',
    components,
    '',
    'Rules:',
    '- Call list_widgets before changing or deleting a widget, and list_ids before naming a client, project or tag.',
    '- Use only ids that list_ids returned. A GoalCard needs a client with hasGoals.',
    '- Every range moves with the calendar: a preset such as "thisMonth", {"lastDays": n} for the last',
    '  n days, or {"lastMonths": n} for the last n calendar months, this one included. There are no',
    '  fixed dates; for a past period, say what the closest range covers.',
    '- Earnings, income or revenue is the measure "amount" (rate times billable time).',
    '- "The longest", "the most" or "the top" tasks, projects or clients: a Table grouped by that',
    '  dimension, with the limit asked for (10 if none).',
    '- Time on tasks linked to no issue: filter {"hasIssue": false}; to one, {"hasIssue": true}. To list',
    '  such tasks, use a Table grouped by "task".',
    '- One widget per thing the user wants to see; a Row only for two to four small items side by side.',
    '- If a tool answers with issues, fix the spec at the JSON Pointer paths given and call it again.',
    '- Delete a widget only when the user asks for it.',
    '- When something cannot be built with this catalog, say so plainly instead of approximating.',
    `- Answer briefly, in ${LANGUAGE[locale] ?? 'English'}. Today is ${today}.`,
    '',
    'The spec as JSON Schema (draft 2020-12):',
    JSON.stringify(buildWidgetSchema()),
  ].join('\n')
}
