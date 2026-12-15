# PM04 G2 · FE-06 未成年人前端逐条核对

独立前端基线为 detached **92322a1679f2f4d5d7c1b3b0b73fc450cf7c3db9**，修改留在该工作树供复核。GitHub PR44 后端参照为 **b4bdc92e39259a47df84aa393a4f16911c23fd7e**，已通过只读提交差异核对门禁、列表和测试断言。该提交不在本地对象库，本轮使用本地契约和合成回包，未运行远端后端候选。App 指 Flutter Android 与 Flutter Web 的同源监护页面。Vue 指运营工作台。原 151 项、18 组和 12 条主线仍按冻结登记，G2 联合验收继续开放。[冻结文档](../../pm04/PM04_REQUIREMENTS_FREEZE_20261118.md) · [FE-06 原任务](../../pm04/issues/PM04-FE-06.md) · [PR44 后端差异](https://github.com/Bill-Billion/jingjing/commit/b4bdc92e39259a47df84aa393a4f16911c23fd7e)

原文索引：[00 用户协议 §11](../../sources/contracts-20261029/extracted/00.md#L97) · [01 隐私政策 第八节](../../sources/contracts-20261029/extracted/01.md#L279) · [21 未成年人保护制度 §§4–18](../../sources/contracts-20261029/extracted/21.md#L17) · [37 理性使用 未成年人保护](../../sources/contracts-20261029/extracted/37.md#L77) · [26 退款规则 §1 未成年人误充](../../sources/contracts-20261029/extracted/26.md#L57)

| 原条款和冻结项 | 已实现与本轮确缺 | 定向联测及后端或外部条件 |
| --- | --- | --- |
| 00 §11、01 第八节、21 §§4、6 与 37 成年经营，ACC-DEL-02.01、02.04 | **已实现**。App /account 与艺人实名、Vue /artists 用原实名及角色结果，后端按请求账号本人识别。远端补丁把已知未成年且无关联的公开目录 GET 纳入 MINOR_OPERATION_RESTRICTED。**确缺已补**。App 广场搜索及 /auditions/catalog、Vue 业务公开目录对明确保护拒绝显示监护入口。App 对这些目录拒绝保留同域其它历史访问的独立权限核验。[后端门禁](../../../晶晶日上工程交接包/01_源码/backend_server/src/modules/guardians/gate.js) · [Flutter 合成用例](../../../晶晶日上工程交接包/01_源码/frontend_jingjingshangri_app/test/auditions/auditions_nearby_test.dart) · [Vue 错误映射](../../../晶晶日上工程交接包/01_源码/frontend_ops_workspace/src/business/guardianAccess.ts) | **待联测**。同一合成主体覆盖无合格监护、未成年重验失败、操作机构或切换账号、直接公开目录与本人历史。核广场、艺人、现货、通告、试镜在远端候选下的拒绝提示。真实实名待供应方证据。 |
| 21 §§5–6、9、15，00 §11、01 第八节，ACC-DEL-02.04 | **已实现**。App /contract-six/guardians、Vue /guardians/records 与 /guardians/operations 的监护申请、子女确认与拒绝、独审年龄和关系、异议暂停、监护撤销。远端列表可见关系历史，非独审者的受保护子记录重核当前关系，并处理过滤后的分页。**确缺已补**。已打开监护详情与关联区会重读，离开前台或切换身份清理旧数据，原请求恢复仍可用。[App 监护页](../../../晶晶日上工程交接包/01_源码/frontend_jingjingshangri_app/lib/contract_six/contract_six_pages.dart) · [Vue 监护入口](../../../晶晶日上工程交接包/01_源码/frontend_ops_workspace/src/business/guardians.ts) · [后端差异](https://github.com/Bill-Billion/jingjing/commit/b4bdc92e39259a47df84aa393a4f16911c23fd7e) | **待联测**。监护人、子女、错家庭、独审用同一合成关系检查拒绝、过期、异议、撤回和历史保留。对照持续打开与刷新的列表、子请求、旧游标和迟到回包。书面同意、监护核验材料和真机大字待审。 |
| 21 §§6–10、15 与 37 青少年模式，ACC-DEL-02.04、23.03 | **已实现**。监护人可管理 enabled、daily_minutes、single_minor、daily_minor。孩子明确申请一分钟，服务端管理北京时间 22:00 至次日 08:00、当前预留会话和可读内容。**确缺已补**。App 原“保存本项适龄预览”改为会话内查看，复用临时播放器。App、Vue 定期重核已开适龄目录原页规则与项目，撤权、切换范围或离开前台时清理预览。[适龄内容仓库](../../../晶晶日上工程交接包/01_源码/backend_server/src/modules/guardians/content.js) · [App 监护页](../../../晶晶日上工程交接包/01_源码/frontend_jingjingshangri_app/lib/contract_six/contract_six_pages.dart) · [Vue 目录复核](../../../晶晶日上工程交接包/01_源码/frontend_ops_workspace/src/views/BusinessView.vue) | **待联测**。App /contract-six/guardians?id=关系编号 与 Vue /guardians/content 使用同一合成已审核项目和真实测试 MP4，覆盖预览前、播放中、切后台、第二页失权。核旧目录、迟到字节和临时资源回收。此前已获的设备文件无法由前端收回。生产内容池开启、内容审批及持续准确性另验。 |
| 21 §10 监护模式的主动休息提醒 | **前端缺口与后端数据依赖**。通用 RestReminder 按 /privacy/preferences 与 /privacy/usage 个人偏好，回包标为 PERSONAL_REST_REMINDER。监护 GET links/{id}/usage 的 rest_reminder_minutes 来自已审规则，seconds_reserved 是当天累计预留，可包含未实际使用的时段。POST sessions 返回 slot_until 和预留量，有效的一分钟内换键也复用该时段。未见受监护的实际或连续前台用量、提醒到期信号、确认或跨端语义。本轮保留阈值显示和手动申请。[通用提醒](../../../晶晶日上工程交接包/01_源码/frontend_jingjingshangri_app/lib/account/rest_usage.dart) · [监护策略](../../../晶晶日上工程交接包/01_源码/backend_server/src/modules/guardians/policy.js) · [监护使用和会话](../../../晶晶日上工程交接包/01_源码/backend_server/src/modules/guardians/repository.js) | **明确缺口，需后端回包联动**。[12 月 1 日产品决议](../../pm04/PM04_MINORS_POLICY_DECISION.md)要求青少年模式在实际使用时主动触发休息提醒。App 和 Vue 现在区分预留时段与实际时长；App 通用提醒在切后台或锁屏时隐藏原状态，回到前台先读服务器。建议复用现有前台心跳和提醒确认，不按预留秒数推算，不改写孩子个人设置。等后端确定有效规则来源、到期/确认和账号多设备时间语义，再接当前合成关系检验。 |
| 21 §§7–9、11、37 禁经营、充值、付费抽奖等，ACC-DEL-19.05、23.03 | **已实现**。现行年龄、主体和业务门禁位于服务端。App 钱包与 Vue 监护保留已合法访问的原历史入口。附近试镜拒绝后回到手动目录并继续遵守目录门禁。消费同意回包明确关闭真实付款。[冻结口径](../../pm04/PM04_REQUIREMENTS_FREEZE_20261118.md) · [后端门禁](../../../晶晶日上工程交接包/01_源码/backend_server/src/modules/guardians/gate.js) | **待联测**。直接充值、投票、付费抽奖、试镜、商业交易、机构代办、旧成功回执读取与写入重放逐项复核。真实渠道另验。 |
| 21 §§12、15、37 消费控制，ACC-DEL-23.03 | **已实现**。App 和 Vue 用既有监护单笔消费同意，服务端有单笔、日限。钱包本人的月度额度与冷静期有独立用途。产品已确认，无实际付款的监护同意只沿用单笔、单日规则；实际充值/消费月限与放宽冷静期归本人现金控制，不在监护同意台账另建。[监护规则](../../../晶晶日上工程交接包/01_源码/backend_server/src/modules/guardians/policy.js) · [本人消费规则](../../../晶晶日上工程交接包/01_源码/backend_server/src/modules/wallet/consumer-controls.js) | **定向联测**。监护同意保持不触发真实付款；本人现金月限、跨日跨月、并发占用及冷静期走现有钱包路径单独复核。 |
| 21 §13、37 原路退回、26 §1 与清分前后路径，ACC-DEL-23.03 | **已实现**。App /wallet/guardian-refunds 使用重新校验的关系和原充值，本人历史在 /wallet/refunds。Vue /wallet-refunds/operations/原案件编号 做独审与任务。交易原付款监护申请另由 /guardians/records 办理。审核中、核定待到账、渠道未知、成功、驳回、取消分别显示。既有 W18 同一合成原充值覆盖部分退款、拒绝、取消、撤权和丢回包恢复，版本、原请求和结果见原报告。[App 充值退款](../../../晶晶日上工程交接包/01_源码/frontend_jingjingshangri_app/lib/wallet/recharge_refunds.dart) · [Vue 独审](../../../晶晶日上工程交接包/01_源码/frontend_ops_workspace/src/views/RechargeRefundOperationsView.vue) · [W18 同记录证据](../../pm04/qa18/ROUND_38_GUARDIAN_REFUND.md) | **待联测/外部**。按远端补丁同案复核子女历史读取和未发送取消、监护撤权后私有读取与退款派发拒绝、渠道未知的原请求恢复。交易原支付的清分后追偿和真实渠道凭证另验。 |
| 00 §11、01 第八节、21 §§5、9、14–16 的隐私与敏感信息 | **已实现**。App 监护详情的必要资料查询及处理申请，Vue /guardians/information 与隐私独审。已知未满 14 岁采集与建模沿用原限制。前端复核仅决定受保护资料展示，处理完成取原业务回执。[监护信息和隐私服务](../../../晶晶日上工程交接包/01_源码/backend_server/src/modules/guardians/repository.js) | **待联测/外部**。错家庭、撤权后开放详情与读取、合法更正及删除、原回执、文件与日志留存。专项儿童政策、PIA、存储及实际执行凭证待外部材料。 |
| 21 §§16–18、37 涉少举报，ACC-DEL-23.04 | **已实现**。App 帮助与反馈、隐私申诉、通告举报和 Vue 运营入口已有。本批复用这些路径。[既有 FE-06 预核](FRONTEND_G2_PRECHECK_20261123.md) · [S3-C 原范围回执](../../pm04/qa18/S3_C_REQUIREMENT_CLOSEOUT_20261127.md) | **待联测/外部**。合成相关举报按分派、独审、处置、通知、复核走原单。专岗联系方式、报告义务、处置时效、年度评估与第三方过滤效果需运营和合规证据。 |

## Android 附近试镜交接

- /auditions/catalog 中选择「查找附近试镜」，明确同意后才触发前台粗定位。城市按钮可随时返回手动，Flutter Web 与其它平台沿用原路径。默认 100 公里，可选择附近关键词，复用原方案卡片与预约操作，并展示「距声明服务区域约 N 公里」，0 表示同一格点。有游标的扫描空页仍可续查。权限、服务、账号、身份、筛选或离开前台使旧结果失效。[Flutter 实现](../../../晶晶日上工程交接包/01_源码/frontend_jingjingshangri_app/lib/auditions/auditions_pages.dart) · [Android 桥接](../../../晶晶日上工程交接包/01_源码/frontend_jingjingshangri_app/android/app/src/main/kotlin/com/jingjingshangri/jingjingshangri_app/AuditionLocation.kt) · [查询契约](../../../contracts/openapi.yaml#L36461)
- Android 桥接只交付 0.01 度整数格点，含 +180° 回绕和极点归一。核有效粗略权限与可用服务，样本等待最多 12 秒，前台结束停止采样。查询只带个人 Bearer，无代理身份、幂等键、URL 位置或命令恢复状态。[账户传输](../../../晶晶日上工程交接包/01_源码/frontend_jingjingshangri_app/lib/account/account_api.dart) · [响应校验](../../../晶晶日上工程交接包/01_源码/frontend_jingjingshangri_app/lib/auditions/auditions_api.dart)
- /auditions/offer 的「公开接试镜／公开一口价」与 Vue 现有方案动作属于发布和可见性。两处源码未发现声明或撤回网格的 UI 入口，既有本人 GET/POST /api/v1/auditions/offers/{record_id}/distance-location 提供独立能力。Flutter 测试使用独立合成成年买卖双方，带当前声明网格的已审、公开、可约线下方案及未来时段。后端既有隔离测试覆盖正常创建、独审、声明和撤回，供联合重用。[本人声明契约](../../../contracts/openapi.yaml#L36361) · [后端夹具](../../../晶晶日上工程交接包/01_源码/backend_server/test/audition-distance.integration.test.cjs) · [前端夹具](../../../晶晶日上工程交接包/01_源码/frontend_jingjingshangri_app/test/auditions/auditions_nearby_test.dart)

## 验收请求

固定前端补丁与 PR44 后端联合候选后，从同一合成关系验无监护拒绝、打开期间撤销、旧预览和迟到数据、跨家庭、独审、断线与历史退款恢复。Android 真机验 OS 前台粗略授权、旧版兼容、拒绝、定位服务关闭、超时、无匹配及原城市查找和原购买继续。按实际条件留准确版本、设备、合成原记录编号、日志和截图。

## 本机验证回执

API 契约 0.31.82-rc.1。准确前端版本以包含本报告的独立交付提交为准；未将本轮改动与已交付的旧 APK 或 PR44 后端视为同一构建。

| 检查 | 范围和结果 |
| --- | --- |
| Flutter 3.47.5 / Dart 3.13.4 | pub get --offline 和 dart analyze . 均退出 0，静态分析无问题。43 项定向 unit/widget 通过，0 失败、0 跳过。包括 8 项附近试镜与目录拒绝，原手动城市、预约、监护预览失权、切换身份、原请求恢复、个人休息提醒和充值退款。已用标准 flutter test 运行七个定向测试文件，退出 0。定位使用 MethodChannel 替身，HTTP 使用假适配器。[附近试镜检查](../../../晶晶日上工程交接包/01_源码/frontend_jingjingshangri_app/test/auditions/auditions_nearby_test.dart) · [监护检查](../../../晶晶日上工程交接包/01_源码/frontend_jingjingshangri_app/test/engagement/contract_six_test.dart) |
| Vue | 离线 npm ci、vue-tsc 及 Vite 构建退出 0。监护/合同 15 组、退款恢复 5 组、公开推荐 7 组通过。测试的 Vite middleware 有辅助 WebSocket 监听受限提示，场景通过退出 0。生产构建有体积提示。检查使用模型、合成回包与组件，未打开真实媒体或运行联合环境。[监护专项](../../../晶晶日上工程交接包/01_源码/frontend_ops_workspace/tools/test-six-contract.mjs) · [退款恢复专项](../../../晶晶日上工程交接包/01_源码/frontend_ops_workspace/tools/test-recharge-refund-hydration.mjs) · [公开推荐专项](../../../晶晶日上工程交接包/01_源码/frontend_ops_workspace/tools/test-discovery-recommendations.mjs) |
| Android 产物与真机 | 指定现有 Android SDK 后，Gradle 因本机未找到 Java Runtime 退出 1，未生成 APK。本轮没有启动或安装模拟器。Kotlin 原生编译、实际前台授权、旧版定位 provider、正式安装与大字号设备验收待可用环境。 |
| Flutter Web | 缓存工具链以 --no-pub --no-web-resources-cdn 构建退出 0。使用不可用 API 占位地址验证编译，未运行远端业务。主脚本 SHA-256 为 **0faabd90f931c7bf11ccf9eccc85073ff9f862bb6f1ddc6b21cab7e859014acf**。 |

Vue 构建入口 dist/index.html 的 SHA-256 为 **e0a54b11d4348631a71bf4a6fb0a157a32c5ae5ee7285e825857decc02ed0ee7**。本轮本地验证未触发 CI。

## 后端联动与候选冻结

主动休息提示唯一待接入口：建议后端确认在现有使用读/心跳/确认契约中，以当前有效监护关系、青少年模式和服务端时钟判断规则，并由服务端返回确切到期信号；如果需扩展响应，先同步 schema、字段和范围。不要将监护阈值写进本人偏好或把分钟预留当成实际时长。需约定短暂离开、长时间锁屏、同账号两台设备、撤销/更换关系、调整或关闭控制及已到期确认重试的行为。

验收最小用例：同一合成子女关闭本人提醒后，青少年使用到阈值仍出现主动提示；锁屏期间无新弹出，恢复重新查询；撤销或关闭后不弹旧提示；监护人本人及其他账号无串案；确认沿用版本和原请求键，正常成年人提醒不退化。再核定位允许/拒绝与原城市路径。现有 Android 真机包、后端基线 CI 或组件替身均不单独视为本候选联合验收。
