//! Invoice exports.

use super::*;

#[test]
fn an_invoice_export_carries_timestamps() {
    let c = mem();
    let ws = make_workspace(&c);
    let client = create_client(&c, sample_client(&ws)).unwrap();

    let export = create_invoice_export(
        &c,
        NewInvoiceExport {
            client_id: client.id.clone(),
            month: "2026-09".into(),
            provider: "lexware".into(),
            external_id: "lx-1".into(),
            total_cents: 120_000,
            currency: "EUR".into(),
        },
    )
    .unwrap();

    assert!(!export.updated_at.is_empty());
    assert!(export.deleted_at.is_none());
}

#[test]
fn invoice_exports_round_trip_and_filter_by_client() {
    let c = mem();
    let ws = make_workspace(&c);
    let a = create_client(&c, sample_client(&ws)).unwrap();
    let b = create_client(&c, sample_client(&ws)).unwrap();

    let make = |client_id: &str, external_id: &str| NewInvoiceExport {
        client_id: client_id.to_string(),
        month: "2026-09".into(),
        provider: "lexware".into(),
        external_id: external_id.to_string(),
        total_cents: 123_456,
        currency: "EUR".into(),
    };

    create_invoice_export(&c, make(&a.id, "inv-a")).unwrap();
    create_invoice_export(&c, make(&b.id, "inv-b")).unwrap();

    assert_eq!(list_invoice_exports(&c, None).unwrap().len(), 2);
    let for_a = list_invoice_exports(&c, Some(&a.id)).unwrap();
    assert_eq!(for_a.len(), 1);
    assert_eq!(for_a[0].external_id, "inv-a");
    assert_eq!(for_a[0].total_cents, 123_456);
}

/// The absence of a UNIQUE(client_id, month) constraint is a deliberate
/// decision, not an oversight: a second invoice for the same client
/// and month is legitimate (a correction, a forgotten task), and the
/// guard against an accidental repeat lives in the UI confirmation, not
/// the schema. Adding such a constraint to schema.sql fails this test,
/// which points at the reasoning above.
#[test]
fn invoice_exports_allow_a_second_invoice_for_the_same_month() {
    let c = mem();
    let ws = make_workspace(&c);
    let a = create_client(&c, sample_client(&ws)).unwrap();

    let make = |external_id: &str| NewInvoiceExport {
        client_id: a.id.clone(),
        month: "2026-09".into(),
        provider: "lexware".into(),
        external_id: external_id.to_string(),
        total_cents: 1,
        currency: "EUR".into(),
    };

    create_invoice_export(&c, make("inv-1")).unwrap();
    create_invoice_export(&c, make("inv-2")).unwrap();

    let for_a = list_invoice_exports(&c, Some(&a.id)).unwrap();
    assert_eq!(for_a.len(), 2);
    let mut external_ids: Vec<&str> = for_a.iter().map(|e| e.external_id.as_str()).collect();
    external_ids.sort();
    assert_eq!(external_ids, vec!["inv-1", "inv-2"]);
}
