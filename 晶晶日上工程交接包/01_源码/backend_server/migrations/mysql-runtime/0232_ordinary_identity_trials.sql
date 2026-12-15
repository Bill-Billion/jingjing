CREATE TABLE ordinary_identity_trials (
  id VARCHAR(96) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  settings_sha CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  used_attempts TINYINT UNSIGNED NOT NULL DEFAULT 0,
  CONSTRAINT ordinary_identity_trial_cap CHECK (used_attempts <= 6)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin
