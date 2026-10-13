# Backups

Settings → Backup (desktop only) writes backups to a folder on a schedule,
restores a complete backup, and exports time entries as CSV.

## Formats

| Format | File | Keeps | Restore |
|---|---|---|---|
| Complete backup (default) | `<slug>-backup_<date>_<time>.json.gz` | every row of every table, as stored | yes |
| Super Productivity | `<slug>-backup_<date>_<time>.json` | clients, projects, tasks, time per day, breaks | through Import (adds, does not replace) |

Both formats rotate together: the 30 newest files are kept, plus one per day
for the last three weeks (`src/utils/backupFile.ts`).

### The complete backup

Gzip-compressed JSON (`src/backup/completeBackup.ts`). Gzip because browsers
(`CompressionStream`) and every operating system read and write it without
extra code. A year of tracked time is about 150 KB, five times smaller than the
JSON alone. Unzipped, it is readable JSON:

```json
{
  "format": "complete-backup",
  "version": 1,
  "createdAt": "2026-10-14T08:00:00.000Z",
  "tables": {
    "workspaces": { "columns": ["id", "name", ...], "rows": [["w1", "Work", ...]] },
    ...
  }
}
```

- `tables` holds every synced table (`DUMP_TABLES` in
  `src/storage/sql/tableDump.ts`), soft-deleted rows and `_extra` included.
  Column names come from the database itself, so a column a later migration
  adds is backed up without code changes.
- Values are text, numbers or `null`, as SQLite stores them (booleans are
  0/1, timestamps ISO-8601 UTC).
- `version` changes only when the document's shape changes, not when a column
  is added. A file with a higher version, an unknown table or an unknown column
  comes from a newer app and is refused.

## Restoring

Restore replaces all data with the backup, in one database transaction: all of
it lands, or nothing changes.

- **Signed out only.** While signed in, sync's triggers would upload the
  deletes and inserts to every device, so the restore is refused, in the UI and
  again in the database (`SYNC_ACTIVE:`). After signing in again, the first
  sign-in asks whether to upload the restored data.
- **A safety backup first.** With a backup folder set, the current data is
  saved as a complete backup before anything is replaced. If that fails,
  nothing is restored. Without a folder, the confirmation says the current data
  cannot be brought back.
- **Running timers come back stopped**, at their last saved beat (or start plus
  banked time); a running break ends at the moment of the backup. Otherwise a
  backup restored days later would count those days as worked.
- **Checked twice.** The file is checked completely before the question is
  shown (format, version, every table, every value, gzip intact). The database
  then checks every reference (`pragma_foreign_key_check`) before committing.
- A column the backup lacks takes its default: added columns are nullable or
  have one (see `src/storage/schema.sql`).
- The app reloads afterwards.

A Super Productivity backup is not restored: the restore says to use Import.

## Time entries as CSV

One row per finished entry (`src/backup/entriesCsv.ts`), columns as Toggl Track
and Clockify import them: Client, Project, Task, Description, Billable, Tags,
Start date, Start time, End date, End time, Duration (`H:MM:SS`), Duration
(decimal). Headers are English in every language because those importers accept
nothing else. Times are the exporting device's local time. Durations are the
credited time, which is less than the span while timers ran in parallel.
