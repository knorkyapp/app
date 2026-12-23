---
neverApprove:
  - '**/migrations/**'
  - 'src-tauri/src/migrations.rs'
  - 'src/storage/schema.sql'
  - '.github/**'
  - '.railway/**'
  - 'deploy/**'
  - 'docker/**'
  - 'docker-compose.yml'
  - 'scripts/release.mjs'
  - 'scripts/release/**'
  - '**/Dockerfile'
  - '.macroscope/**'
---

# When a pull request may be approved without a person

An approved pull request can merge by itself, and a merge into `main` goes
live. Approve small fixes, tests, docs and server changes that do what their
description says.

Leave these to a person:

- Sign-in, API keys, permissions, plans, or encryption.
- Anything that deletes or rewrites data people have stored.
