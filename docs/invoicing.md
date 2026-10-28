# Invoicing

The desktop app turns one client's month into a **draft** invoice in Lexware
Office, sevDesk or easybill: one line per task, its hours times its rate,
the client's tax type, the month as the service period. The user reviews and
sends it in that tool; the app never finalizes, sends or books anything.
Every other invoicing tool is meant to be reached through the REST API and
automation tools (Zapier, Make, n8n).

## Behind a feature switch

sevDesk and easybill are built but not released: they stay hidden until the
`invoiceTools` feature is switched on (`src/config/features.ts`). Off, the
app offers Lexware Office alone, as before. To switch it on:

- **For a build:** set `VITE_FEATURES=invoiceTools` when building.
- **On one device**, for trying it with a real account: in the app's
  developer tools, run
  `localStorage.setItem('<app slug>.features', 'invoiceTools')` (the key is
  `settingKey('features')`) and reload.

An invoice another device already sent to sevDesk or easybill keeps its
tool either way, for the "already invoiced" check.

## How it is built

- One seam, `InvoiceProvider` (`src/integrations/invoicing/types.ts`), and
  one folder per tool: `src/integrations/{lexware,sevdesk,easybill}/`. A
  provider turns the provider-neutral `InvoiceDraft`
  (`src/utils/report/toInvoiceDraft.ts`) into its own request.
- Requests go through `providerRequest` (`src/integrations/invoicing/http.ts`):
  the token from the keychain, one rate gate per tool, a fixed backoff on
  `429`, and the tool's refusal kept as issue lines.
- **Desktop only.** Each token lives in the OS keychain under the tool's id
  (`lexware`, `sevdesk`, `easybill`), and requests leave through the Tauri
  HTTP plugin, so CORS never applies. Each API host is allowed in
  `src-tauri/capabilities/default.json`.
- A client holds one customer per tool: `lexware_contact_id`,
  `sevdesk_contact_id`, `easybill_customer_id` (sync protocol 6, see
  [sync.md](sync.md)).
- The invoice page offers every tool that has a token and a customer for the
  client; with several, the user picks. `invoice_exports.provider` records
  where each month went, and the "already invoiced" check asks that tool
  whether the invoice still exists.

## Tax types

| Client   | Lexware Office     | sevDesk (bookkeeping 2.0)                  | easybill                                  |
| -------- | ------------------ | ------------------------------------------ | ----------------------------------------- |
| net      | `taxType: net`     | `taxRule` 1, net `price`                   | `vat_option` null, `calc_vat_from` 0, net |
| gross    | `taxType: gross`   | `taxRule` 1, `priceGross`, `showNet` false | `calc_vat_from` 1, `single_price_gross`   |
| vat-free | `taxType: vatfree` | `taxRule` 11 (§19 small business), rate 0  | `vat_option: smallBusiness`, rate 0       |

Lexware Office takes euros only; sevDesk and easybill take the client's
currency.

## Per tool

- **Lexware Office:** `https://api.lexware.io`, 2 requests a second. The
  account's tax rules are read when a customer is linked, so a small business
  is set to vat-free before it sends.
- **sevDesk:** `https://my.sevdesk.de/api/v1`, the token as the bare
  `Authorization` header. The token check reads the bookkeeping version and
  refuses an account still on 1.0 (the app writes tax rules, which 1.0 does
  not know). A draft is `POST /Invoice/Factory/saveInvoice` with status 100;
  its contact person is the account's first user (`GET /SevUser`), its unit
  the account's hour unit (`GET /Unity`), else "piece".
- **easybill:** `https://api.easybill.de/rest/v1`, `Bearer` token, 10
  requests a minute on PLUS: requests are spaced 6 s apart. The customer
  list is read once (up to 1000) and searched in the app, as the API has no
  free-text search. A document stays a draft until `/documents/{id}/done`,
  which the app never calls.

## Not checked against a real account yet

`GET /SevUser`, `GET /Unity`, the sevDesk and easybill document addresses
(the "open" button goes to the tool's start page for now) and easybill's
token page come from community use, not the tools' OpenAPI files. Before a
release, create one draft in each tool with a test account.
