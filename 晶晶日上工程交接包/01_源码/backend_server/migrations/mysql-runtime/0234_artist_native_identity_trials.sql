CREATE TABLE artist_native_identity_trials (
  id VARCHAR(96) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  revision CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  used_attempts INT UNSIGNED NOT NULL DEFAULT 0,
  CHECK(used_attempts <= 3)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin
