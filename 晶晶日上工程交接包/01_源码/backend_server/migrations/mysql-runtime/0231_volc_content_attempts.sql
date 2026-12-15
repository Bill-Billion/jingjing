CREATE TABLE volc_content_attempts (
 data_id VARCHAR(96) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
 approval_id VARCHAR(96) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 source_sha CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 modality VARCHAR(12) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 inspection JSON NOT NULL,
 queries INT UNSIGNED NOT NULL DEFAULT 0,
 next_query_at DATETIME(6) NOT NULL,
 result JSON NULL,
 FOREIGN KEY(approval_id) REFERENCES volc_content_trials(approval_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin
