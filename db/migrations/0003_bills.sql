-- Freeze "prices include VAT" on each bill, like the rates, so later settings changes don't rewrite old receipts.
ALTER TABLE bills ADD COLUMN vat_included boolean NOT NULL DEFAULT false;

-- An order has at most one unpaid bill at a time ("Summarize bill" twice returns the same one).
CREATE UNIQUE INDEX one_open_bill_per_order ON bills (order_id) WHERE status = 'open';
