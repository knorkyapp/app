//! The record of invoices already sent to the invoicing provider.

use rusqlite::{Connection, Row};

use super::{new_id, now_iso};
use crate::models::{InvoiceExport, NewInvoiceExport};

fn map_invoice_export(row: &Row) -> rusqlite::Result<InvoiceExport> {
    Ok(InvoiceExport {
        id: row.get("id")?,
        client_id: row.get("client_id")?,
        month: row.get("month")?,
        provider: row.get("provider")?,
        external_id: row.get("external_id")?,
        total_cents: row.get("total_cents")?,
        currency: row.get("currency")?,
        created_at: row.get("created_at")?,
        updated_at: row.get("updated_at")?,
        deleted_at: row.get("deleted_at")?,
    })
}

pub fn list_invoice_exports(
    conn: &Connection,
    client_id: Option<&str>,
) -> Result<Vec<InvoiceExport>, String> {
    // Two prepared statements rather than one with an `?1 IS NULL OR` clause:
    // the filtered form can use idx_invoice_exports_client_month, the combined
    // one cannot.
    let rows = match client_id {
        Some(id) => {
            let mut stmt = conn
                .prepare(
                    "SELECT * FROM invoice_exports WHERE client_id = ?1 AND deleted_at IS NULL \
                     ORDER BY created_at DESC",
                )
                .map_err(|e| e.to_string())?;
            let mapped = stmt
                .query_map([id], map_invoice_export)
                .map_err(|e| e.to_string())?;
            mapped.collect::<rusqlite::Result<Vec<_>>>()
        }
        None => {
            let mut stmt = conn
                .prepare("SELECT * FROM invoice_exports WHERE deleted_at IS NULL ORDER BY created_at DESC")
                .map_err(|e| e.to_string())?;
            let mapped = stmt
                .query_map([], map_invoice_export)
                .map_err(|e| e.to_string())?;
            mapped.collect::<rusqlite::Result<Vec<_>>>()
        }
    };
    rows.map_err(|e| e.to_string())
}

pub fn create_invoice_export(
    conn: &Connection,
    input: NewInvoiceExport,
) -> Result<InvoiceExport, String> {
    let id = new_id();
    let now = now_iso();
    conn.execute(
        "INSERT INTO invoice_exports
             (id, client_id, month, provider, external_id, total_cents, currency, created_at, updated_at, deleted_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?8, NULL)",
        rusqlite::params![id, input.client_id, input.month, input.provider, input.external_id, input.total_cents, input.currency, now],
    )
    .map_err(|e| e.to_string())?;
    conn.query_row(
        "SELECT * FROM invoice_exports WHERE id = ?1",
        [&id],
        map_invoice_export,
    )
    .map_err(|e| e.to_string())
}
