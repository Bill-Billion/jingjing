-- MySQL 8.4, single session, existing validation-only SELECT account, stop on error.
-- No approval files, keys, identity records, object names or full receipts returned.
START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY;

WITH ranked AS (
  SELECT version, name, checksum, status,
         ROW_NUMBER() OVER (PARTITION BY version ORDER BY attempt DESC) AS seq
  FROM jx_volc_validation.platform_schema_migrations
)
SELECT /*+ SET_VAR(group_concat_max_len=131072) */
       COUNT(*) AS versions, MAX(version) AS latest,
       SUM(status = 'APPLIED') AS applied,
       SHA2(GROUP_CONCAT(CONCAT(version,' ',name,' ',checksum,CHAR(10))
                         ORDER BY version SEPARATOR ''),256) =
       '1e309a370d88e276ba97af9d54fbc1b879ef814c1bff1a0d83dceaab31f0e58e' AS matches_candidate
FROM ranked WHERE seq=1;

SELECT approval_id, totals->'$.total' AS submissions, totals->'$.units' AS reserved_units,
       totals->'$.reserved_cost_fen' AS reserved_fen
FROM jx_volc_validation.volc_content_trials
WHERE approval_id IN ('prod-s5-text-20261224','prod-s5-image-20261224','prod-s5-imageplus-20261224')
ORDER BY approval_id;

SELECT approval_id, modality, COUNT(*) AS attempts, COUNT(DISTINCT source_sha) AS distinct_samples,
       SUM(queries) AS queries, SUM(result IS NULL) AS no_recorded_result,
       SUM(source_sha IN (
        '7134ca321f7089444f99c267182ecc309c976cb5a76898bc04ed604a8dfe30c5',
        'a3ffc38cf56cbca7d1275be1eceb16dbd84671ba35871d486d2eda35cecbc948',
        '40a543c88e9ae030e484d527eea16fd73f8c917767f0f7c3124bc7ba4a974b89',
        '9a9adf480f96ca1ec56428e6a1216abf1d6b55c1dbbf186ec1722d4fefe41e92'
       )) AS known_digests
FROM jx_volc_validation.volc_content_attempts
WHERE approval_id IN ('prod-s5-text-20261224','prod-s5-image-20261224','prod-s5-imageplus-20261224')
GROUP BY approval_id,modality ORDER BY approval_id,modality;

SELECT approved_budget_id, used_attempts FROM jx_volc_validation.phase3_image_budget
WHERE approved_budget_id IN ('prod-s5-20261224-front1','prod-s5-20261224-frontplus1');

SELECT COUNT(DISTINCT a.id) AS matching_assets, COUNT(DISTINCT g.id) AS linked_groups
FROM jx_volc_validation.supply_assets a
LEFT JOIN jx_volc_validation.phase3_portrait_artifacts p ON p.asset_id=a.id
LEFT JOIN jx_volc_validation.phase3_records g ON g.id=p.group_id AND g.kind='PORTRAIT_GROUP'
WHERE a.content_sha256='9a9adf480f96ca1ec56428e6a1216abf1d6b55c1dbbf186ec1722d4fefe41e92'
  AND a.byte_size=294548;
ROLLBACK;
