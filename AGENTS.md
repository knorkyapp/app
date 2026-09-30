# Notes for coding agents

## Before reporting a change as done

`pnpm test`, `pnpm lint` and `pnpm build` must all pass. For changes under
`src-tauri/` or `server/`, `cargo test` in that crate must pass too.

## The app's name is a placeholder

Never write the app's name or slug literally in code. Use `APP_NAME`,
`APP_SLUG`, `settingKey()` (`src/config/app.ts`) or `crate::identity`
(`src-tauri/src/identity.rs`); both read `src/config/app-identity.json`.
Stored or wire names that need no brand get none. See "Renaming the app" in
`docs/building.md`.

## Files that must not change, not even their comments

- `server/migrations/*.sql` — sqlx checksums every applied migration, and a
  server whose database ran the old text refuses to start. Add a new migration
  instead.
- `src/storage/schema.sql` — its fingerprint is pinned to `BASELINE_REVISION`
  in `src-tauri/src/migrations.rs`. See "Schema migrations" in `docs/sync.md`.
