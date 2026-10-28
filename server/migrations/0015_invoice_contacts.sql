-- A client's contact in sevDesk and its customer in easybill, beside its
-- Lexware Office contact: where the desktop app sends that client's draft
-- invoices. NULL: the client is not linked to that tool.
ALTER TABLE clients ADD COLUMN sevdesk_contact_id TEXT;
ALTER TABLE clients ADD COLUMN easybill_customer_id TEXT;
