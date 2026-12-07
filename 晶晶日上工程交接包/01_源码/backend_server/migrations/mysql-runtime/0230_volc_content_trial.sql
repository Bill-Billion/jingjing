CREATE TABLE volc_content_trials (
 approval_id VARCHAR(96) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
 config_revision CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 totals JSON NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin
