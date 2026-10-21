//! `get_earnings`: the month report's money per client and month, over rows
//! seeded through the real upload path, and whether the month was invoiced.

mod common;

use common::mcp::{seed_catalog, McpHarness};
use common::unique_user_id;
use common::upload::{new_id, patch, put};
use serde_json::{json, Value};

const H: i64 = 3_600_000;
const T: &str = "2026-09-01T08:00:00.000Z";

fn finished(op: i64, task: &str, start: &str, ms: i64) -> Value {
    put(
        op,
        "time_entries",
        &new_id("entry"),
        json!({"task_id": task, "start_time": start, "end_time": start,
               "duration_ms": ms, "created_at": T, "updated_at": T}),
    )
}

#[tokio::test]
async fn a_months_money_is_the_month_reports() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp-earn");
    let c = seed_catalog(&h, &user).await;
    let (rated, internal, running) = (new_id("task"), new_id("task"), new_id("task"));
    h.inner
        .upload_ok(
            &c.device,
            json!([
                // Acme bills 80 €/h, gross, 19 %
                patch(1, "clients", &c.client, json!({"hourly_rate_cents": 8000, "tax_type": "gross", "updated_at": T})),
                put(2, "tasks", &rated, json!({"project_id": c.website, "title": "Rated", "hourly_rate_cents": 12000, "created_at": T, "updated_at": T})),
                put(3, "tasks", &internal, json!({"project_id": c.website, "title": "Internal", "billable": 0, "created_at": T, "updated_at": T})),
                put(4, "tasks", &running, json!({"project_id": c.website, "title": "Running", "created_at": T, "updated_at": T})),
                put(5, "task_links", &format!("{rated}:linear:u-1"), json!({"task_id": rated, "source": "linear", "external_id": "u-1", "identifier": "ENG-1", "url": "https://linear.app/x/issue/ENG-1", "linked_at": T})),
                // 10.2146 h at the client's rate: billed as 10.21 h = 816.80
                finished(6, &c.open, "2026-09-03T08:00:00.000Z", 36_772_641),
                // 2 h at the task's own 120 €/h
                finished(7, &rated, "2026-09-02T08:00:00.000Z", 2 * H),
                // 1 h on a non-billable task, still in the month report
                finished(8, &internal, "2026-09-04T08:00:00.000Z", H),
                // another month
                finished(9, &c.open, "2026-08-31T08:00:00.000Z", 5 * H),
                // running: not in the report
                put(10, "time_entries", &new_id("entry"), json!({"task_id": running, "start_time": "2026-09-05T08:00:00.000Z", "duration_ms": H, "created_at": T, "updated_at": T, "owner_device_id": c.device.device_id, "heartbeat_at": T})),
                put(11, "invoice_exports", &new_id("export"), json!({"client_id": c.client, "month": "2026-09", "provider": "lexware", "external_id": "inv-9", "total_cents": 100_000, "currency": "EUR", "created_at": T, "updated_at": T})),
            ]),
        )
        .await;

    let answer = h
        .call(
            &h.token(&user),
            "get_earnings",
            json!({"from_month": "2026-09", "timezone": "Europe/Berlin"}),
        )
        .await;

    assert!(!answer.is_error, "{}", answer.text);
    let months = answer.json["months"].as_array().unwrap();
    assert_eq!(months.len(), 1, "{}", answer.text);
    let m = &months[0];
    assert_eq!(m["month"], "2026-09");
    assert_eq!(m["client"], "Acme");
    assert_eq!(m["currency"], "EUR");
    // 816.80 + 240.00 + 80.00
    assert_eq!(m["amount_cents"], 113_680);
    assert_eq!(m["non_billable_amount_cents"], 8_000);
    assert_eq!(m["billable_amount_cents"], 105_680);
    assert_eq!(m["non_billable_hm"], "1:00");
    assert_eq!(m["tax_type"], "gross");
    assert_eq!(m["gross_cents"], 113_680);
    assert_eq!(m["net_cents"], 95_529);
    assert_eq!(m["tax_cents"], 18_151);
    let tasks: Vec<(&str, i64)> = m["tasks"]
        .as_array()
        .unwrap()
        .iter()
        .map(|t| {
            (
                t["task"].as_str().unwrap(),
                t["amount_cents"].as_i64().unwrap(),
            )
        })
        .collect();
    // first started first
    assert_eq!(
        tasks,
        vec![
            ("Rated", 24_000),
            ("Write invoice", 81_680),
            ("Internal", 8_000)
        ]
    );
    assert_eq!(m["tasks"][0]["identifier"], "ENG-1");
    assert_eq!(m["tasks"][0]["rate_cents"], 12_000);
    assert_eq!(m["tasks"][1]["tracked_hours"], 10.21);
    assert_eq!(m["invoice"]["exported"], true);
    assert_eq!(m["invoice"]["exports"][0]["total_cents"], 100_000);
    assert_eq!(m["invoice"]["tracked_minus_exported_cents"], 13_680);
}

#[tokio::test]
async fn a_month_not_yet_invoiced_says_so() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp-earn");
    let c = seed_catalog(&h, &user).await;
    h.inner
        .upload_ok(
            &c.device,
            json!([finished(1, &c.open, "2026-08-10T08:00:00.000Z", H)]),
        )
        .await;

    let answer = h
        .call(
            &h.token(&user),
            "get_earnings",
            json!({"from_month": "2026-07", "to_month": "2026-09", "timezone": "UTC",
                   "client_id": c.client}),
        )
        .await;

    assert!(!answer.is_error, "{}", answer.text);
    let m = &answer.json["months"][0];
    assert_eq!(m["month"], "2026-08");
    // no rate anywhere: 0
    assert_eq!(m["amount_cents"], 0);
    assert_eq!(
        m["invoice"],
        json!({"exported": false, "exports": [], "tracked_minus_exported_cents": null})
    );
}

#[tokio::test]
async fn bad_ranges_and_another_users_client_are_refused() {
    let h = McpHarness::start().await;
    let (user, other) = (unique_user_id("mcp-earn"), unique_user_id("mcp-earn"));
    let c = seed_catalog(&h, &user).await;
    seed_catalog(&h, &other).await;
    let token = h.token(&other);
    let cases = [
        (
            json!({"from_month": "2026-09", "to_month": "2026-08", "timezone": "UTC"}),
            "to_month must not be before from_month.",
        ),
        (
            json!({"from_month": "2024-01", "to_month": "2026-01", "timezone": "UTC"}),
            "The range from from_month to to_month must be at most 24 months.",
        ),
        (
            json!({"from_month": "Sept", "timezone": "UTC"}),
            "from_month must be written YYYY-MM, e.g. 2026-09.",
        ),
        (
            json!({"timezone": "UTC", "client_id": c.client}),
            "No client with that id in your account.",
        ),
    ];
    for (args, sentence) in cases {
        let answer = h.call(&token, "get_earnings", args).await;
        assert!(answer.is_error, "{sentence}");
        assert_eq!(answer.text, sentence);
    }
}
