# Contributing

Thanks for taking the time to contribute. Bug reports, fixes and small
improvements are all welcome. For a larger change, please open an issue first
so we can agree on the approach before you spend time on it.

## Development setup

You need Rust (stable), Node 24 with pnpm, and libclang. Platform details are
in [docs/building.md](docs/building.md).

```sh
pnpm install
pnpm tauri dev
```

The sync backend is optional for most work. To run it locally, see
[docs/self-hosting.md](docs/self-hosting.md).

## Before you open a pull request

Run the checks that CI runs:

```sh
pnpm lint
pnpm test
pnpm build
cargo test --manifest-path src-tauri/Cargo.toml
```

If you changed `server/`, also run its tests. They need a Postgres instance
in `DATABASE_URL`:

```sh
cargo clippy --manifest-path server/Cargo.toml --all-targets -- -D warnings
cargo test --manifest-path server/Cargo.toml
```

The server's static SQL is checked at compile time against the query data
in `server/.sqlx/`. If you add or change one of those queries, run
`cargo sqlx prepare` and commit the updated `.sqlx/`. See "Queries and
`.sqlx/`" in [server/README.md](server/README.md).

## Guidelines

- Add or update tests for any change in behaviour.
- Keep pull requests focused on one change.
- Do not write the app's name literally in code. Use `APP_NAME`, `APP_SLUG`
  and `settingKey()` from `src/config/app.ts`, or `crate::identity` in Rust.
  See "Renaming the app" in [docs/building.md](docs/building.md).
- Do not edit `server/migrations/*.sql` or `src/storage/schema.sql`. Both are
  checksummed. Add a new migration instead; see "Schema migrations" in
  [docs/sync.md](docs/sync.md).
- Write commit messages in the imperative mood ("Add CSV export", not
  "Added CSV export").

## License

By contributing, you agree that your contributions are licensed under the
[AGPL-3.0-or-later](LICENSE).
