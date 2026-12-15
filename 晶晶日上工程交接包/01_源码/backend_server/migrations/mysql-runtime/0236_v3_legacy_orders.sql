-- Apply during a write drain. This set is closed: never inferred from client flags or timestamps.
CREATE TABLE v3_legacy_orders (
  order_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY
) ENGINE=InnoDB AS SELECT id AS order_id FROM trade_records WHERE kind='ORDER';
