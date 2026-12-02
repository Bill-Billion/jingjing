# PM04 当前任务驾驶舱

**当前为 PM04 G2 前端差量交付。定位待 Android 验证，FE-06 待主动休息提醒联动，联合验收未开始。**

[第一批回执](qa18/G2_FIRST_BATCH_20261201.md) · [后端矩阵](../reviews/pm04/MINOR_REQUIREMENT_BACKEND_MATRIX.md) · [前端交接](../reviews/pm04/G2_FRONTEND_HANDOFF_20261201.md) · [易用性清单](../reviews/pm04/USABILITY_BACKLOG.md)

[前端交付回执](../reviews/pm04/G2_FRONTEND_DELIVERY_20261201.md)（源码 `aef5b03e`）。

本批后端候选 `b4bdc92e`。正式验收保留 19 通过、124 部分、8 未运行。

> 本页由 board.json 的 PM04 记录生成；原需求、历史统计和原件保留。

[执行入口](README.md) · [计划](PM04_PLAN.md) · [原需求冻结](PM04_REQUIREMENTS_FREEZE_20261118.md)

|任务|阶段|建议负责人|实际领取|执行状态|
|---|---|---|---|---|
|PM04-BE-01|G0|chengcongcong222|chengcongcong222|BASELINE_CI_VERIFIED_PENDING_SIGN_OFF|
|PM04-FE-02|G0|Bill-Billion|Bill-Billion|REGRESSION_VERIFIED_PENDING_SIGN_OFF|
|PM04-JT-03|G1|chengcongcong222 + Bill-Billion（分别认领）|chengcongcong222|SCOPED_EVIDENCE_VERIFIED_PENDING_SIGN_OFF|
|PM04-PM-04|G2|产品负责人 + 法务（未指派GitHub人员）|待本人领取|TECHNICAL_MAPPING_RECORDED_PENDING_PRODUCT_LEGAL_REVIEW|
|PM04-BE-05|G2|chengcongcong222|chengcongcong222|TARGETED_FIXES_VERIFIED_PENDING_JOINT|
|PM04-FE-06|G2|Bill-Billion|待本人领取|FRONTEND_PARTIAL_DELIVERY_PENDING_GUARDIAN_REST_AND_JOINT_QA|
|PM04-QA-07|G2|双方 + 维护者（分别签认）|待本人领取|NOT_STARTED|
|PM04-RL-08|G3|Bill-Billion + chengcongcong222 + 甲方|待本人领取|NOT_STARTED|

共同节奏：独立开发、集中交付，再固定双方版本整批联测，最后维护者实际审阅。

G0 技术基线 CI 已通过，待正式审阅。G1 所列原生范围 17/18 组和 12/12 链，实体范围 6/8，G18 部分。G2 按原义务继续。G3 发布 NO-GO。

PR40历史：App 1155通过/74失败/1跳过；18组0/18、12整链部分、151条19/124/8不变。

JT-03 原正式认领只覆盖后端准备；前端局部实测与整批正式验收分别记录。

更新领取：本人修改 board.json#pm04_cycle_20261118，再运行 python scripts/pm04_check.py --render。
