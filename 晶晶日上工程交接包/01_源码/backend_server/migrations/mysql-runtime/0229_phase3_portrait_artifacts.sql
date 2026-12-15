CREATE TABLE phase3_portrait_artifacts (
 asset_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
 group_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 FOREIGN KEY(asset_id) REFERENCES supply_assets(id),
 FOREIGN KEY(group_id) REFERENCES phase3_records(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin
