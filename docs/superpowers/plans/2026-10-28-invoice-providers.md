# Invoice Providers Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The desktop app creates draft invoices in sevDesk and easybill as it already does in Lexware Office, behind one provider seam.

**Architecture:** A provider-neutral draft (`InvoiceDraft`) is built from the month report; each provider (`src/integrations/<id>/provider.ts`) turns it into its own request through a shared, rate-gated HTTP helper. Clients carry one contact column per provider; the invoice page offers every provider that has a token and a contact for the client.

**Tech Stack:** Vue 3 + Pinia + vue-i18n, Vitest, Tauri 2 (`@tauri-apps/plugin-http`, keyring), Rust/axum sync server, Postgres, SQLite.

**Spec:** `docs/superpowers/specs/2026-10-28-invoice-providers-design.md`

## Global Constraints

- Every user-facing word goes through `src/i18n/index.ts`, English and German (AGENTS.md).
- Never log a token, key or whole API response (AGENTS.md "Logging").
- Schema changes are new migrations only; `src/storage/schema.sql` mirrors the desktop schema (AGENTS.md "Changing the database schema").
- `.vue` blocks stay under template 150 / script 200 / style 150 lines (`vue/max-lines-per-block`); split before passing.
- Invoicing stays desktop-only (`isTauri()`); tokens in the OS keychain via `src/integrations/secrets.ts`.
- Sync protocol becomes 6 in `server/src/routes/upload.rs` (`PROTOCOL_VERSION`), `src/sync/api.ts` (`PROTOCOL`) and `src-tauri/src/sync/http.rs` (`PROTOCOL`); `MIN_PROTOCOL` stays 4.
- Before done: `pnpm test`, `pnpm lint`, `pnpm build`, `pnpm format:check`, `cargo test` in `server/` and `src-tauri/`; `pnpm audit:phone --states` after UI changes.
- A `CHANGELOG.md` line under "Unreleased"; the private feature list is updated (personal skill `app-feature-list`), never mentioned in tracked files.

## Review Focus

1. A sevDesk account still on bookkeeping Update 1.0: the token check refuses it with a message saying why, instead of a 422 at send time. (Task 3, test `refuses an account on sevdesk Update 1.0`.)
2. easybill PLUS allows 10 requests a minute: a contact search right before a send must not end in a 429 the user sees. (Task 4, test `spaces requests six seconds apart and retries a 429`.)
3. A client linked to two providers: the user picks one, and the export is recorded under that provider. (Task 6, test `offers a choice when two providers can take the invoice`.)
4. An app on protocol 5 that edits a client keeps the sevDesk and easybill contact a newer app set. (Task 2, server test `an_app_on_protocol_5_keeps_the_invoice_contacts_it_does_not_know`.)
5. An earlier export recorded for a provider whose token is gone: the history shows it as unknown, nothing throws. (Task 6, test `an earlier export for a provider without a token reads as unknown`.)

---

### Task 1: The provider seam, with Lexware moved onto it

No behaviour change: every existing invoice test passes unchanged except for renamed imports.

**Files:**

- Create: `src/integrations/invoicing/types.ts`, `src/integrations/invoicing/http.ts`, `src/integrations/invoicing/registry.ts`, `src/integrations/lexware/provider.ts`
- Modify: `src/integrations/lexware/{client,types,invoices,contacts}.ts`, `src/utils/report/toInvoiceDraft.ts`, `src/utils/report/invoiceSendError.ts`, `src/composables/useInvoiceExport.ts`, `src/composables/usePreviousInvoice.ts`, `src/components/report/InvoiceLinesTable.vue`, `src/components/report/InvoiceExport.vue`
- Test: `src/integrations/invoicing/http.test.ts`, `src/integrations/lexware/provider.test.ts`, existing tests

**Interfaces:**

- Produces (`invoicing/types.ts`):
  - `type ProviderId = 'lexware' | 'sevdesk' | 'easybill'`
  - `type InvoiceErrorKind` = Lexware's current kinds (`notConfigured | unauthorized | badRequest | notFound | notAllowed | rateLimited | server | network | createdUnverifiable`); `class InvoiceApiError extends Error { kind; status: number | null; issues: string[] }`. `LexwareApiError` becomes an alias export of it, so old imports keep compiling until Task 1 ends; remove the alias in the same task.
  - `interface InvoiceLine { name: string; hours: number /* 2 decimals */; unitPriceCents: number /* net, or gross when taxType is gross */ }`
  - `interface InvoiceDraft { contactId: string; invoiceDate: string /* YYYY-MM-DD */; serviceStart: string; serviceEnd: string /* YYYY-MM-DD */; title: string; introduction: string; unitName: string; currency: string; taxType: TaxType; taxRatePercentage: number; lines: InvoiceLine[] }`
  - `interface ContactMatch { id: string; label: string; customerNumber: string | null }`
  - `interface InvoiceProvider { id: ProviderId; name: string /* brand, untranslated */; account: string /* keychain account */; tokenUrl: string; contactField: 'lexwareContactId' | 'sevdeskContactId' | 'easybillCustomerId'; currencies: 'EUR' | 'any'; verifyToken(token: string, transport?: Transport): Promise<TokenCheck>; searchContacts(term: string): Promise<ContactMatch[]>; createDraft(draft: InvoiceDraft): Promise<{ id: string }>; status(id: string): Promise<'exists' | 'deleted' | 'unknown'>; invoiceUrl(id: string): string; taxRequirement?(): Promise<TaxRequirement | null> }`
- Produces (`invoicing/http.ts`): `interface ApiConfig { base: string; account: string; minGapMs: number; authHeader(token: string): string; readIssues(body: unknown): string[] }` and `providerRequest(config: ApiConfig, path: string, init: { method: 'GET' | 'POST'; body?: unknown; signal?: AbortSignal }, deps?: ApiDeps): Promise<unknown>` — today's `lexwareRequest` generalized (gate per config, 429 backoff `[1000, 2000, 4000]`, `kindFor` status mapping, `notConfigured` without a key). `ApiDeps` = today's `LexwareDeps`.
- Produces (`invoicing/registry.ts`): `PROVIDERS: readonly InvoiceProvider[]` (Lexware only in this task) and `providerFor(id: ProviderId): InvoiceProvider`.
- Produces: `toInvoiceDraft(input: InvoiceDraftInput & { contactId: string }): { draft: InvoiceDraft; expectedTotalCents: number }` — the contact comes from the chosen provider's client field, not from `client.lexwareContactId`.
- Produces: `useInvoiceExport({ report, client, monthKey, provider: () => InvoiceProvider })`; `usePreviousInvoice().check(records, canAsk)` asks `providerFor(record.provider).status(...)`.

- [ ] **Step 1:** Write `src/integrations/lexware/provider.test.ts`: `it('maps a draft to the request Lexware got before')` builds an `InvoiceDraft` from the inputs of the existing "net, two lines" case in `toInvoiceDraft.test.ts` and expects `toLexwareDraft(draft)` to equal that test's expected `LexwareInvoiceDraft` (copy it). Same for a gross and a vatfree case. And `src/integrations/invoicing/http.test.ts`: move the request tests from `lexware/client.test.ts` (auth header, 429 backoff, kinds, `notConfigured`) onto `providerRequest` with a test config whose `authHeader` is `(t) => 'Bearer ' + t`.
- [ ] **Step 2:** Run `pnpm vitest run src/integrations` — expect FAIL (modules missing).
- [ ] **Step 3:** Implement the types, `providerRequest`, `toLexwareDraft(draft: InvoiceDraft): LexwareInvoiceDraft` (Lexware's date format `YYYY-MM-DDT00:00:00.000+hh:mm` moves here from `toInvoiceDraft.ts`), `lexwareProvider: InvoiceProvider`, the registry. Then switch `toInvoiceDraft`, `useInvoiceExport` (provider from a getter; `SUPPORTED_CURRENCY` becomes `provider.currencies`; `exports.record({ provider: provider().id, … })`; `openInLexware` becomes `openInProvider`), `usePreviousInvoice`, `invoiceSendError` (`InvoiceApiError`) and `InvoiceLinesTable` (prop `lines: InvoiceLine[]`, `currency`). `InvoiceExport.vue` passes `providerFor('lexware')` for now.
- [ ] **Step 4:** Run `pnpm test` — expect all green; `pnpm lint`.
- [ ] **Step 5:** Commit `refactor(invoice): one provider seam, Lexware Office on it`.

### Task 2: Contact columns for sevDesk and easybill

**Files:**

- Create: `server/migrations/0015_invoice_contacts.sql`, `src-tauri/migrations/0008_invoice_contacts.sql`
- Modify: `src-tauri/src/migrations.rs` (`MIGRATIONS`), `src/storage/schema.sql`, `src/domain/types.ts` (`Client.sevdeskContactId`, `Client.easybillCustomerId: string | null`, both on the update type), `src/domain/schemas.ts`, `src/storage/sql/clients.ts`, `src/storage/memoryAdapter.ts`, the three `PROTOCOL` constants, `server` schema fingerprint test, `src/sync/__fixtures__/raw-tables.json`, `src-tauri/src/test_rows.rs`, `docs/sync.md` (protocol 6 and what it added)
- Test: `src/storage/repository.contract.ts`, `server/tests/upload_protocol.rs`

**Interfaces:**

- Produces: columns `clients.sevdesk_contact_id TEXT`, `clients.easybill_customer_id TEXT` (nullable, no default) on server, desktop and `schema.sql`; `Client.sevdeskContactId` and `Client.easybillCustomerId`.

- [ ] **Step 1:** Contract test `it('keeps a client\'s sevDesk and easybill contacts')`: create a client, `updateClient(id, { sevdeskContactId: '123', easybillCustomerId: '456' })`, read back both; set `null`, read back `null`. Server test `an_app_on_protocol_5_keeps_the_invoice_contacts_it_does_not_know` modelled on `an_app_on_protocol_4_keeps_the_own_time_it_does_not_know`: PUT a client with both columns on protocol 6, PATCH its name on protocol "5", expect both columns unchanged.
- [ ] **Step 2:** Run `pnpm vitest run src/storage` and `cargo test --test upload_protocol` (server, with `DATABASE_URL` from `../.env`) — expect FAIL.
- [ ] **Step 3:** Write the migrations (`ALTER TABLE clients ADD COLUMN …` ×2 each), the mapping, bump the protocol to 6, update fixtures and the fingerprint.
- [ ] **Step 4:** Run `pnpm test`, `cargo test` in `server/` and `src-tauri/` — expect green (the `schema_consistency` test agrees).
- [ ] **Step 5:** Commit `feat(sync): clients carry a sevDesk and an easybill contact (protocol 6)`.

### Task 3: sevDesk provider

**Files:**

- Create: `src/integrations/sevdesk/{api.ts,provider.ts,types.ts}` and `provider.test.ts`
- Modify: `src-tauri/capabilities/default.json` (`https://my.sevdesk.de/*`), `src/integrations/invoicing/registry.ts`

**Interfaces:**

- Consumes: `providerRequest`, `InvoiceProvider`, `InvoiceDraft` (Task 1).
- Produces: `sevdeskProvider: InvoiceProvider` with `id 'sevdesk'`, `name 'sevDesk'`, `account 'sevdesk'`, `tokenUrl 'https://my.sevdesk.de/admin/userManagement'`, `contactField 'sevdeskContactId'`, `currencies 'any'`; config `base 'https://my.sevdesk.de/api/v1'`, `authHeader: (t) => t`, `minGapMs 250`, plus header `User-Agent: <APP_NAME> invoice export` from `src/config/app.ts`.

- [ ] **Step 1:** Tests with a fake transport (the `deps()` pattern of `lexware/client.test.ts`):
  - `verifies a token through the bookkeeping version` — `GET /Tools/bookkeepingSystemVersion` → `{ objects: { version: '2.0' } }` → `{ ok: true }`.
  - `refuses an account on sevdesk Update 1.0` — version `'1.0'` → `{ ok: false, reason }` with the i18n key `integrations.sevdeskOldVersion`.
  - `searches contacts by name` — `GET /Contact?depth=1&name=Acme&limit=25` → maps `{ id, name, customerNumber }` (a person: `surename familyname`) to `ContactMatch`.
  - `creates a draft invoice` — first `GET /SevUser` (take `objects[0].id`) and `GET /Unity` (the entry whose `name` matches `/^(std|stunde|hour)/i`, else id 1); then `POST /Invoice/Factory/saveInvoice` whose body equals, for a net draft of one line (2.5 h at 8000 cents, 19 %, EUR):
    ```json
    {
      "invoice": {
        "objectName": "Invoice",
        "mapAll": true,
        "contact": { "id": "<contactId>", "objectName": "Contact" },
        "contactPerson": { "id": "<sevUserId>", "objectName": "SevUser" },
        "invoiceDate": "31.10.2026",
        "deliveryDate": "01.10.2026",
        "deliveryDateUntil": "31.10.2026",
        "header": "<title>",
        "headText": "<introduction>",
        "status": "100",
        "invoiceType": "RE",
        "currency": "EUR",
        "discount": 0,
        "showNet": true,
        "taxRule": { "id": "1", "objectName": "TaxRule" },
        "taxRate": 0,
        "taxText": "",
        "taxType": "default",
        "addressCountry": { "id": 1, "objectName": "StaticCountry" }
      },
      "invoicePosSave": [
        {
          "objectName": "InvoicePos",
          "mapAll": true,
          "quantity": 2.5,
          "price": 80,
          "name": "<line name>",
          "unity": { "id": "<unityId>", "objectName": "Unity" },
          "taxRate": 19
        }
      ]
    }
    ```
    (dates as `dd.mm.yyyy`; `taxRate`/`taxText`/`taxType`/`addressCountry` sent because the schema marks them required, `taxType` "default" is ignored once `taxRule` is given). Gross: `priceGross` instead of `price`, `showNet: false`. Vatfree: `taxRule` id "11", position `taxRate: 0`. Returns `{ id: String(objects.invoice.id) }`; a 2xx without that id throws `createdUnverifiable`.
  - `reads an invoice's status` — 200 → `exists`; 404 or 400 → `deleted`; network error → `unknown`.
  - `reads sevDesk's error message` — `{ error: { message: 'x' } }` → issues `['x']`.
- [ ] **Step 2:** `pnpm vitest run src/integrations/sevdesk` — FAIL.
- [ ] **Step 3:** Implement; `invoiceUrl()` returns `https://my.sevdesk.de/` (spec: start page until confirmed); register it.
- [ ] **Step 4:** Tests green; `pnpm lint`.
- [ ] **Step 5:** Commit `feat(invoice): sevDesk drafts`.

### Task 4: easybill provider

**Files:**

- Create: `src/integrations/easybill/{api.ts,provider.ts,types.ts}` and `provider.test.ts`
- Modify: `src-tauri/capabilities/default.json` (`https://api.easybill.de/*`), registry

**Interfaces:**

- Produces: `easybillProvider: InvoiceProvider` with `id 'easybill'`, `name 'easybill'`, `account 'easybill'`, `tokenUrl 'https://www.easybill.de/app/settings/api'` (check; else `https://www.easybill.de/`), `contactField 'easybillCustomerId'`, `currencies 'any'`; config `base 'https://api.easybill.de/rest/v1'`, `authHeader: (t) => 'Bearer ' + t`, `minGapMs 6000`.

- [ ] **Step 1:** Tests:
  - `verifies a token` — `GET /customers?limit=1` 200 → ok; 401 → `unauthorized`.
  - `finds customers in one list, filtered here` — one `GET /customers?limit=1000`; term "acm" matches `company_name` "Acme GmbH", `display_name`, or `number`, case-insensitive; a second search within the same `EasybillContacts` instance makes no request.
  - `creates a draft invoice` — `POST /documents` with `{ type: 'INVOICE', customer_id: Number(contactId), title, text_prefix: introduction, document_date, currency, calc_vat_from: 0, vat_option: null, items: [{ type: 'POSITION', description, quantity: 2.5, unit: unitName, single_price_net: 8000, vat_percent: 19 }] }` and the service period as text in `text_prefix`'s last line (`Leistungszeitraum: 01.10.2026 – 31.10.2026`, translated by the caller through `introduction`); gross: `calc_vat_from: 1`, `single_price_gross`; vatfree: `vat_option: 'smallBusiness'`, `vat_percent: 0`. Never calls `/done`.
  - `spaces requests six seconds apart and retries a 429` — with a fake clock: two requests are 6000 ms apart; a 429 then 200 resolves.
  - `reads an invoice's status` — 200 exists, 404 deleted.
- [ ] **Step 2:** FAIL. **Step 3:** implement, register; `invoiceUrl()` → `https://www.easybill.de/`. **Step 4:** green. **Step 5:** Commit `feat(invoice): easybill drafts`.

### Task 5: Settings and client form for every provider

**Files:**

- Create: `src/components/settings/InvoiceContactPicker.vue`, `InvoiceContactSearchModal.vue` (renamed from the `Lexware*` pair, with a `provider: InvoiceProvider` prop; the `Lexware*` files and their tests move, not copy)
- Modify: `src/components/ClientInvoicingFields.vue` (one picker per provider whose token is stored; `taxFromLexware` only for Lexware), `src/components/ClientForm.vue` (two new fields), `src/pages/settings/integrations.vue` (one `ProviderToken` card per provider, from `PROVIDERS`), `src/settings/entries.ts` (`sevdesk-token`, `easybill-token`, `desktopOnly`), `src/i18n/index.ts` (`integrations.sevdeskTokenDesc`, `integrations.easybillTokenDesc`, `integrations.sevdeskOldVersion`, `invoice.contactIn` "{provider} contact" / "Kontakt in {provider}"; Lexware-named keys that are now generic take `{provider}`)
- Test: the moved picker/modal tests run per provider (`describe.each(PROVIDERS)`), `ClientInvoicingFields.test.ts`, `integrations.test.ts`

- [ ] **Step 1:** Tests: `shows a contact picker for each provider with a stored token` (keys for sevdesk only → one picker, labelled "Kontakt in sevDesk"); `saves the picked easybill customer on the client`; settings: `offers a token card for Lexware Office, sevDesk and easybill on the desktop`.
- [ ] **Step 2:** FAIL. **Step 3:** implement; keep each `.vue` block under its limit (split `ClientInvoicingFields` into a per-provider row component if needed). **Step 4:** `pnpm test`, `pnpm lint`. **Step 5:** Commit `feat(invoice): sevDesk and easybill in settings and the client form`.

### Task 6: The invoice page picks the provider

**Files:**

- Modify: `src/components/report/InvoiceExport.vue` (provider choice; neutral labels), `src/composables/useInvoiceExport.ts`, `src/pages/invoice/[client]/[month].vue`, `src/i18n/index.ts` (`invoice.openIn` "Open in {provider}", `invoice.deletedIn`, `invoice.errors.providerSays`, `invoice.sendTo` "Send to"), `server/src/mcp/server.rs:515` and `server/src/ops/earnings.rs` comments (no provider name in tool text), `scripts/responsive/invoice.mjs` (fakes per provider)
- Create (if `InvoiceExport.vue` passes a block limit): `src/components/report/InvoiceProviderChoice.vue`
- Test: `src/components/report/InvoiceExport.test.ts`, `usePreviousInvoice.test.ts`

**Interfaces:**

- Consumes: `PROVIDERS`, `providerFor`, `InvoiceProvider.contactField`.
- Produces: `availableProviders(client: Client, tokens: ReadonlySet<ProviderId>): InvoiceProvider[]` in `src/integrations/invoicing/registry.ts` — providers with a token and a non-null `client[provider.contactField]`, in `PROVIDERS` order.

- [ ] **Step 1:** Tests:
  - `offers a choice when two providers can take the invoice` — tokens for lexware and easybill, both contacts set → a radio group; picking easybill and sending calls `easybillProvider.createDraft` and records `provider: 'easybill'`.
  - `sends without asking when one provider can` — no choice shown.
  - `explains what is missing when no provider can` — `invoice.blocked.noProvider` text.
  - `lets sevDesk send a USD invoice and keeps Lexware at EUR` — currency block only for Lexware.
  - `an earlier export for a provider without a token reads as unknown` — history line shows `invoice.historyUnknown`.
- [ ] **Step 2:** FAIL. **Step 3:** implement. **Step 4:** `pnpm test`, `pnpm lint`, `pnpm build`, `cargo test` (server), `pnpm audit:phone --states --width 390 --width 360 --width 320` and look at the invoice screenshots. **Step 5:** Commit `feat(invoice): send a month to Lexware Office, sevDesk or easybill`.

### Task 7: Docs, changelog, feature list

**Files:**

- Modify: `CHANGELOG.md` ("Unreleased": "Draft invoices can now go to sevDesk and easybill too, …"), `docs/` (a short `docs/invoicing.md`: providers, where tokens live, tax mapping table from the spec, what is not verified with a real account), `private/funkotron/docs/app-features.md` "Invoices" (in its own repo, on a branch)

- [ ] **Step 1:** Write the docs and changelog. **Step 2:** Full checks: `pnpm test`, `pnpm lint`, `pnpm build`, `pnpm format:check`, `cargo test` in `server/` and `src-tauri/`. **Step 3:** Commit `docs: invoicing with Lexware Office, sevDesk and easybill`; feature list committed in its repo.

## Not verified without real accounts

`GET /SevUser`, `GET /Unity`, the sevDesk and easybill document URLs, and easybill's token page URL come from community use, not the OpenAPI files. Before the release, create one draft in each tool with a real (test) account.
