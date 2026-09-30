-- A row can now carry two log rows for one op: the op's own row, and a
-- `cascade` row when the server soft-deleted that same row as a side effect
-- (a row arriving under a deleted ancestor is written deleted). The dedupe
-- key therefore tells cascade rows apart from the op's own row; a re-sent
-- op still conflicts with its own earlier row and its own cascade rows.
ALTER TABLE sync_change_log
  DROP CONSTRAINT IF EXISTS sync_change_log_user_id_client_id_op_id_table_name_row_id_key;
CREATE UNIQUE INDEX sync_change_log_dedupe
  ON sync_change_log (user_id, client_id, op_id, table_name, row_id, (status = 'cascade'));
