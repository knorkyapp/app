-- A client's contact in sevDesk and its customer in easybill, beside its
-- Lexware Office contact; NULL: the client is not linked to that tool.
-- Added rather than rebuilt, so the two columns follow `_extra` (as in
-- schema.sql): rebuilding `clients` would drop a table that projects,
-- invoice exports and goals point at while foreign keys are on. A value an
-- older build received from sync waited in `_extra` and is moved into its
-- column.
ALTER TABLE clients ADD COLUMN sevdesk_contact_id TEXT;
ALTER TABLE clients ADD COLUMN easybill_customer_id TEXT;
UPDATE clients
   SET sevdesk_contact_id = json_extract(_extra, '$.sevdesk_contact_id'),
       easybill_customer_id = json_extract(_extra, '$.easybill_customer_id'),
       _extra = nullif(json_remove(_extra, '$.sevdesk_contact_id', '$.easybill_customer_id'), '{}')
 WHERE json_valid(_extra);
