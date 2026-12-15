CREATE TABLE ordinary_identity_attempts (
  id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  trial_id VARCHAR(96) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  account_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  operation_key VARCHAR(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  request_mac CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  outcome ENUM('UNKNOWN','MATCH','MISMATCH') NOT NULL DEFAULT 'UNKNOWN',
  provider_request_id VARCHAR(96) CHARACTER SET ascii COLLATE ascii_bin NULL,
  consent_version VARCHAR(48) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  UNIQUE KEY ordinary_identity_command (account_id, operation_key),
  KEY ordinary_identity_latest (account_id, trial_id, created_at, id),
  FOREIGN KEY (trial_id) REFERENCES ordinary_identity_trials(id),
  FOREIGN KEY (account_id) REFERENCES identity_accounts(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin
