CREATE TABLE phase3_records (
 id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
 kind ENUM('FOUNDATION','CARD_IMPORT','PORTRAIT_GROUP','HANDOVER','TRANSFER') NOT NULL,
 scope_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 singleton_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
 owner_party_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 created_by CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 current_status VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 object_version INT UNSIGNED NOT NULL DEFAULT 1,
 data_json JSON NOT NULL,
 data_sha256 CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 UNIQUE KEY phase3_single_instance(kind,singleton_id),
 KEY phase3_scope(kind,scope_id,id),
 KEY phase3_queue(kind,current_status,id),
 FOREIGN KEY(owner_party_id) REFERENCES parties(id),
 FOREIGN KEY(created_by) REFERENCES identity_accounts(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin
