# Dashboard spike: agent-built widgets

A time-boxed experiment for the dashboard whose widgets an AI agent writes as
json-render specs. It answers whether the approach holds before a table, an
API or MCP tools are built. Open it on the dev server, after the demo data:
`http://localhost:1420/?seed`, "Try it out", then `/dev/dashboard` (the page
is gone from a production build).

## What is here

| Part                                                                              | Where                                                            |
| --------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| Catalog: components, their strict Zod props, data sources                         | `src/dashboard/catalog/`                                         |
| Validator with JSON Pointer errors, forbids `state`, actions, `$` expressions     | `catalog/validateSpec.ts`                                        |
| JSON Schema export for the server, committed                                      | `catalog/widgetSchema.ts`, `server/dashboard/widget.schema.json` |
| Data: range presets, the report engine per widget, chart series                   | `src/dashboard/data/`                                            |
| Components: `Chart` (ECharts), `Metric`, `GoalCard` (wraps `WorkGoalCard`), `Row` | `src/dashboard/widgets/`                                         |
| Frame with per-widget fallback, grid (grid-layout-plus), phone stack              | `WidgetFrame.vue`, `DashboardGrid.vue`                           |
| Example and broken widgets, shared by the app's and the server's tests            | `src/dashboard/fixtures/`                                        |
| Server check of the same fixtures against the schema                              | `server/tests/widget_schema.rs`                                  |

## What it showed

- **json-render's Vue renderer works in the app** (Vue 3.5, Zod 4). Our own
  components get their props through `defineRegistry`; a `Renderer` inside a
  `JSONUIProvider` draws a spec.
- **Data-aware components work.** `Chart` and `Metric` run the report engine
  (`buildReport`) on the local entries themselves; the spec names only a
  range, a filter and a grouping. Nothing in a spec is data.
- **App cards fit as adapters.** `GoalCard` is `WorkGoalCard` with the data
  `useDashboardStats` gives it; the only change to the card is a `bare`
  variant without its own card frame.
- **A strict schema can be generated.** One `if`/`then` per component (not a
  `oneOf`) makes both validators name the wrong prop: e.g.
  `/elements/a/props/source/groupBy/0: Invalid option: expected one of …`.
  The Rust `jsonschema` crate (0.62, draft 2020-12) refuses every broken
  fixture at or above the path the app's validator names.
- **Broken widgets stay contained.** An invalid spec, a component from a newer
  catalog, or a render error shows a message in that widget only.
- **Theme and layout:** charts take the app's colours and font and follow a
  theme switch live; a phone stacks the widgets in one column, nothing to drag.

## Learned on the way

- json-render's own `catalog.jsonSchema()` and `catalog.validate()` check only
  the component name; the strict schema here is built from each component's
  Zod props instead.
- `groupBy` as a union of two tuples gave the agent "matches neither form";
  an array with `min(1).max(2)` names the wrong dimension by index.
- Vue's SFC compiler cannot read props from a `z.infer` type, so each widget
  takes one `config` object prop.
- ECharts draws on a canvas, which inherits no CSS: font and colours are read
  from the tokens and passed in.
- The dashboard route chunk is about 260 kB gzipped, mostly ECharts; it loads
  only with the page.

## The AI chat (built on the spike)

The dashboard now has a real page, `/dashboard`, and an AI chat in the right
side panel that writes its widgets. Desktop and web, for accounts whose plan
has the `ai-chat` feature (docs/capabilities.md), and off until turned on in
Settings → AI assistants.

| Part                                                                                | Where                                                                 |
| ----------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| Services (Claude, ChatGPT, Gemini) through the AI SDK, the user's own key           | `src/ai/providers.ts`, `src/ai/chatModel.ts`                          |
| Key in the OS keychain or the account (web: the account), checked by listing models | `src/ai/aiKeys.ts`, `src/ai/checkKey.ts`, `ProviderToken.vue`         |
| The model's tools: list, look up ids, create, change, delete a widget               | `src/ai/widgetTools.ts`                                               |
| One question: up to ten model steps, refused specs go back to be fixed              | `src/ai/runChat.ts`, `src/ai/aiChatStore.ts`                          |
| Widgets stored in the synced `dashboard_widgets` table (protocol 15)                | `src/stores/dashboard.ts`, docs/sync.md                               |
| Panel, settings, page                                                               | `src/components/ai/`, `AiChatSettings.vue`, `src/pages/dashboard.vue` |

- Every request goes through our server, never straight to the service:
  `src/ai/aiFetch.ts` sends it to `POST /integrations/ai/{provider}`
  (`server/src/routes/integrations/ai.rs`), which checks the sign-in and the
  `ai-chat` feature, forwards only the chat's own paths, two at a time per
  user, and never logs a key.
- The key is kept like the issue trackers' tokens: sealed in the account
  (`PUT /integrations/{anthropic|openai|google}/key`, checked by the service
  first) and added by the server, or, on the desktop if the user picks it, in
  the OS keychain and sent along with each request.
- The desktop reaches that route through its usual server connection, whose
  30 s limit a long model answer can exceed; the web app waits 125 s.
- The model gets the catalog and its JSON Schema, never the user's numbers.
  It reads client, project and tag names through a tool when it needs them.
- The conversation lives as long as the window; nothing of it is saved.
- The AI SDK is in the chat panel's own chunk, loaded when it first opens.
- The server does not check `ai-chat` on widget uploads: the feature gates
  the chat, not the table.

## Not done, for the real build

- Storage, REST and MCP tools, and the `dashboard_rev` signal.
- One shared data load per dashboard: each widget reads its own entries now.
- More than one currency in a money widget: it shows the largest.
- "vs. the period before" uses a span of equal length, not the calendar month.
- A table alternative to each chart for screen readers (there is an
  `aria-label` summary only), and the responsive and accessibility audits.
