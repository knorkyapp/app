-- The dashboard's widgets, which the AI chat builds: one row per widget.
-- `spec` is the widget's json-render spec as JSON, written against widget
-- catalog `catalog_version`; `layout` is its place in the grid as JSON
-- ({x, y, w, h}). One dashboard per account for now, so no parent key.
CREATE TABLE IF NOT EXISTS dashboard_widgets (
  id              TEXT PRIMARY KEY,
  title           TEXT NOT NULL,
  spec            TEXT NOT NULL,
  layout          TEXT NOT NULL,
  catalog_version INTEGER NOT NULL,
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL,
  deleted_at      TEXT,
  _extra          TEXT
);
