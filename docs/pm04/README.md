# PM04 当前执行入口

**2026-12-04 当前入口。** [第三阶段统一仓库审查与差量收口](PM04_PHASE3_UNIFIED_CLOSEOUT_20261204.md)。独立候选已合树审查，前端差量待回传后核定联调准入。

**2026-12-02 最新执行入口。** 项目负责人已授权 PM04 第三阶段。先 [最终需求冻结](PM04_PHASE3_REQUIREMENTS_FREEZE_20261202.md)，再 [双端施工计划](PM04_PHASE3_DUAL_TRACK_20261202.md)、[阶段准入](PM04_PHASE3_PLAN_20261202.md)、[工作台规格](PM04_PHASE3_WORKBENCH_20261202.md)、[验收增量](PM04_PHASE3_CHANGE_TRACE_DELTA_20261202.csv) 及 [外部服务节点](../operations/PM04_PHASE3_EXTERNAL_GATE_20261202.md)。[P3-1 契约交接](PM04_PHASE3_CONTRACT_HANDOFF_20261202.md) 固定前后端共享接口版本。旧草案的模型待选、角色/品牌/故事匹配与对标视频、UI 负责新业务设计及 OSS 最后采购已由本批决议替代。既有验收和 G2 状态保留。
- [第三阶段后端集中候选、定向验证及真实服务待件](PM04_PHASE3_BACKEND_DELIVERY_20261202.md)


**2026-12-02 当前入口。** [G2 联合候选与定向验证](qa18/G2_JOINT_CLOSEOUT_20261202.md) · [第三阶段决议与执行草案](PM04_PHASE3_PLAN_20261202.md) · [151 项、18 组、12 链及 43 项原剩余义务映射](PM04_PHASE3_CHANGE_TRACE_20261202.csv) · [工作台及前端/UI交接](PM04_PHASE3_WORKBENCH_20261202.md) · [易用性登记](../reviews/pm04/USABILITY_BACKLOG.md) · [九类外部服务](../operations/EXTERNAL_READINESS.md)。[V5.2 前端修改记录](../reviews/pm04/V52_APP_PLAZA_HOME_20261202.md)另载已实现首页和本轮五栏设计边界；G2 接手以最新回执为准，前期快照不代表当前状态。继续沿用现有 PM04 看板，第三阶段产品开发等待审阅后启动。以下保留前期快照。


**2026-12-01 G2：PR44 前端差量已出候选。** 定位代码待 Android 验证；FE-06 已补监护失权等端侧缺口，主动休息提醒待后端信号，联合验收未开始。[前端回执](../reviews/pm04/G2_FRONTEND_DELIVERY_20261201.md)（源码 `aef5b03e`）。UI 集中设计留第三阶段。按[第一批回执](qa18/G2_FIRST_BATCH_20261201.md)、[当前驾驶舱](PM04_DASHBOARD.md)、[前端交接](../reviews/pm04/G2_FRONTEND_HANDOFF_20261201.md)和[易用性清单](../reviews/pm04/USABILITY_BACKLOG.md)接续。

G1 的原机测与测试工具记录见[机测入口](qa18/README.md)及[最终 Android 交付](qa18/S4_C_FINAL_ANDROID_DELIVERY_20261130.md)。原 151 条及正式审阅继续按原义务执行。

## 以下为原PM04规划与历史起点

本轮按用户要求执行：**双方先独立开发并集中交付，再固定双方准确版本安排整批联调，最后交维护者审核。** PM04 接续尚未验收的 PM03，不把发布计划当作阶段通过。2026-11-19 已核远端 PR40 仍为 OPEN/DRAFT，HEAD `0786030e88e905013c61e3d7e00c052c99301cde`。

先读 [阶段计划](PM04_PLAN.md)、[需求冻结](PM04_REQUIREMENTS_FREEZE_20261118.md)，再读自己负责的 [后端指令](PM04_CORE_CODEX.md) 或 [前端指令](PM04_FRONTEND_CODEX.md)。[任务看板](PM04_DASHBOARD.md) 与 [离线驾驶舱](PM04_DASHBOARD.html) 的领取状态从 `docs/tasks/board.json#pm04_cycle_20261118` 生成；原始任务定义、原包和清单另行 [归档](../sources/pm04-20261118/README.md)。

## 本批目标与分工

|工作|本轮执行范围|交付后再做|
|---|---|---|
|BE-01 / chengcongcong222|已认领；核 CI 原日志，修复 Ubuntu 依赖选择/准备问题，保留真实失败和远端作业证据|依赖通过后区分后端业务失败和前端脚本问题，不以局部成功宣告 G0 通过|
|FE-02 / Bill-Billion|已认领，按用户安排独立工作于既有 PR41 源分支；74 项 App 失败、静态分析及 App/Web 构建见 [前端回执](../reviews/pm04/FRONTEND_PROGRESS_20261123.md)|完整候选与准确 SHA 才进入整批联测；前端自行维护 EXPERIENCE_CURRENT|
|JT-03 / 双方分别认领|本侧只认领后端环境、角色/同记录/文件与复现准备；前端部分待本人认领|双方集中候选齐备后再统一联测；本轮不启动新的跨端整批联测，不合并代码|
|PM-04、BE-05、FE-06|REQUIRED_DEFERRED，G2 必交；已有监护及退款功能保留|逐条覆盖原要求，确证安全漏洞例外立即修，不擅自新增商业规则|
|QA-07、RL-08|先保留验收与外部条件清单，未代维护者/法务/运营领取或签收|原151条、实体机及真实外部条件齐全后实际审阅；当前发布 NO-GO|

## 前端接收方式

共同规划分支为 `pm/pm04-acceptance-20261118`，基于 PR40 的上述完整候选。先 fetch 并核对当前入口、任务及差异；从该共同基线另建自己的开发工作树。若前端原分支还有未交增量，先逐项登记并保留，不能用新分支覆盖或丢弃。日常提交可继续，集中交付时再提供准确 SHA、失败归因表和构建回执。

本侧 CI 修复另在 `core/pm04-ci-20261118`，不把未验证的后端增量暗中变成前端起步前提。只在出现有证据的接口确缺时提出契约差异；已接 W18、W14/W19、W16、W22 不再重派。API 仍为 `0.31.79-rc.1`、迁移 `0225`（225项）。

前端 FE-02 的本人安排与进度以 [驾驶舱](PM04_DASHBOARD.md) 为准；不代表其他任务认领或完整联测通过。8 份 Issue 文本是仓库内任务草稿，尚未创建 GitHub Issue，不自动指派他人。

## 当前边界

历史 App 完整 1155/74失败/1跳过，analyzer 本地 120 warning/info；后端/网页远端依赖准备失败，App远端静态分析失败。原 18 组 0/18、12 整链部分、151 条 19/124/8 保持。已有本机八小时环境不视为常驻服务，2026-11-18 的凭据已过期；异机另建自己的环境，不复制账号会话。

未合并、未部署，不启用真实收费/儿童素材/生产/公网；不动 3490、原离线 APK、项目总览或自动监测。每轮回执写清阶段、动作、效果、剩余、下一步和用户所需，问题及时反馈。任务领取和原始历史快照分别记录；验证入口为 `python scripts/pm04_check.py` 与 `python scripts/collaboration_check.py`。
