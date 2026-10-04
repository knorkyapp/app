// The record of invoices already sent to the invoicing provider.

import { newInvoiceExportSchema } from '@/domain/schemas'
import type { InvoiceExport, NewInvoiceExport } from '../Repository'
import type { SqlRow } from './executor'
import { first, num, optStr, str, type SqlContext } from './common'

function mapInvoiceExport(row: SqlRow): InvoiceExport {
  return {
    id: str(row, 'id'),
    clientId: str(row, 'client_id'),
    month: str(row, 'month'),
    provider: str(row, 'provider'),
    externalId: str(row, 'external_id'),
    totalCents: num(row, 'total_cents'),
    currency: str(row, 'currency'),
    createdAt: str(row, 'created_at'),
    updatedAt: str(row, 'updated_at'),
    deletedAt: optStr(row, 'deleted_at'),
  }
}

export async function listInvoiceExports(
  ctx: SqlContext,
  clientId?: string,
): Promise<InvoiceExport[]> {
  // Two statements rather than one with an `? IS NULL OR` clause: the
  // filtered form can use idx_invoice_exports_client_month, the combined one
  // cannot.
  const rows =
    clientId === undefined
      ? await ctx.db.all(
          'SELECT * FROM invoice_exports WHERE deleted_at IS NULL ORDER BY created_at DESC',
        )
      : await ctx.db.all(
          `SELECT * FROM invoice_exports WHERE client_id = ? AND deleted_at IS NULL
           ORDER BY created_at DESC`,
          [clientId],
        )
  return rows.map(mapInvoiceExport)
}

export async function createInvoiceExport(
  ctx: SqlContext,
  input: NewInvoiceExport,
): Promise<InvoiceExport> {
  const e = newInvoiceExportSchema.parse(input)
  return ctx.db.transaction(async (tx) => {
    const id = ctx.ids.next()
    const now = ctx.clock.nowIso()
    await tx.run(
      `INSERT INTO invoice_exports
         (id, client_id, month, provider, external_id, total_cents, currency, created_at, updated_at, deleted_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?8, NULL)`,
      [id, e.clientId, e.month, e.provider, e.externalId, e.totalCents, e.currency, now],
    )
    const row = await first(tx, 'SELECT * FROM invoice_exports WHERE id = ?', [id])
    if (!row) throw new Error(`invoice export ${id} not found`)
    return mapInvoiceExport(row)
  })
}
