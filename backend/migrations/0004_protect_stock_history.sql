-- Up Migration

-- The row trigger in 0003 does not fire for TRUNCATE, which could therefore
-- erase the whole stock history, directly or through TRUNCATE ... CASCADE.
CREATE TRIGGER inventory_movements_no_truncate BEFORE TRUNCATE ON inventory_movements
  FOR EACH STATEMENT EXECUTE FUNCTION reject_change();

-- Down Migration

DROP TRIGGER inventory_movements_no_truncate ON inventory_movements;
