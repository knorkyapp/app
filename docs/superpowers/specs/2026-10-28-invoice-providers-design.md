# Invoice providers: sevDesk and easybill beside Lexware Office

Approved in chat on 2026-10-28, after comparing unified accounting APIs
(Apideck, Maesn, Chift, Nango): they charge per connected user, need our
server and our account, and none covers easybill, FastBill, Billomat or
Papierkram. So the app talks to the three German tools freelancers use most
itself, and reaches every other tool through webhooks and Zapier, Make or
n8n (a separate plan).

## Goal

From a client's month report, the desktop app creates a draft invoice in
Lexware Office, sevDesk or easybill: one line per task, hours times the
rate, the client's tax type, the service period. The user reviews and
sends it in that tool. Nothing is finalized by the app.

## Decisions

- **One seam, three providers.** An `InvoiceProvider` interface; Lexware is
  refactored onto it without a change in behaviour. A fourth provider later
  is one folder and one registry line.
- **Desktop only, as Lexware today.** Each provider's API token lives in the
  OS keychain (`secrets.ts`, one account name per provider); requests go
  through the Tauri HTTP plugin, so CORS never applies. Each host is added
  to `src-tauri/capabilities/default.json`.
- **One contact column per provider on `clients`:** `sevdesk_contact_id`
  and `easybill_customer_id` (TEXT, null), beside `lexware_contact_id`.
  Adding columns bumps the sync protocol to 6; `MIN_PROTOCOL` stays 4, so
  apps on 4 and 5 keep syncing and cannot clear the new columns.
- **Which provider an invoice goes to:** every provider that has a stored
  token and a contact on this client is offered; with one, it is used; with
  several, the invoice page shows a choice. `invoice_exports.provider`
  records it (`'lexware' | 'sevdesk' | 'easybill'`).
- **Tax type mapping** (the client's `tax_type`):

  | Knorky  | Lexware Office     | sevDesk (Update 2.0)                        | easybill                                  |
  | ------- | ------------------ | ------------------------------------------- | ----------------------------------------- |
  | net     | `taxType: net`     | `taxRule` 1, net `price`                    | `vat_option` null, `calc_vat_from` 0, net |
  | gross   | `taxType: gross`   | `taxRule` 1, `priceGross`, `showNet` false  | `calc_vat_from` 1, `single_price_gross`   |
  | vatfree | `taxType: vatfree` | `taxRule` 11 (§19 Kleinunternehmer), rate 0 | `vat_option: smallBusiness`, rate 0       |

- **Currency:** Lexware stays EUR only; sevDesk and easybill take the
  client's currency (ISO 4217).
- **sevDesk specifics:** base `https://my.sevdesk.de/api/v1`, header
  `Authorization: <token>`. The token check reads
  `/Tools/bookkeepingSystemVersion`; an account still on Update 1.0 is
  refused with a message (we only write `taxRule`). The required
  `contactPerson` is the first user from `GET /SevUser` (used widely, not
  in the OpenAPI file: check with a real account). Draft: `POST
/Invoice/Factory/saveInvoice`, `status` "100", `invoiceType` "RE"; the
  hour unit is looked up with `GET /Unity` (the entry named like "Std" or
  "Stunde"; else unit 1, "Stück"; also not in the OpenAPI file). See the
  plan for the exact body. Contacts: `GET /Contact?depth=1&name=<term>`.
- **easybill specifics:** base `https://api.easybill.de/rest/v1`, header
  `Authorization: Bearer <token>`, 10 requests per minute on PLUS, 60 on
  BUSINESS: requests are spaced 6 s apart. Draft: `POST /documents` with
  `type: INVOICE`; it stays a draft until `/documents/{id}/done`, which the
  app never calls. Prices in cents. Customers: one `GET
/customers?limit=1000`, filtered in the app (the API has no free-text
  search).
- **Open in the tool:** Lexware keeps its permalink. sevDesk and easybill
  open the tool's start page (`https://my.sevdesk.de/`,
  `https://www.easybill.de/`) until a document URL is confirmed with a
  real account.

## Not in this plan

Webhooks for Zapier, Make and n8n; FastBill, Billomat, Papierkram; tokens
in the account for the web app; finalizing or sending invoices.
