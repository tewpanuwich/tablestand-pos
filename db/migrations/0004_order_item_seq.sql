-- A running number for order lines, so tickets and receipts list dishes in the order they were added.
-- (added_at can tie: several dishes added in one tap share a moment.)
ALTER TABLE order_items ADD COLUMN seq bigint GENERATED ALWAYS AS IDENTITY;
CREATE INDEX order_items_order_seq ON order_items (order_id, seq);
