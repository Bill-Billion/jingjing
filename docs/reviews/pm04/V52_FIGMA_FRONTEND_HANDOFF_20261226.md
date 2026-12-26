# V5.2 App UI 复刻与前端交接 · 2026-12-26

## 交付边界

- 设计依据：[晶晶日上 App｜V5.2 全页面设计](https://www.figma.com/design/TatKaPuCHAmY5XBKiZ61Y4/)，01 组件规范、02 页面状态、03 覆盖台账；12 月 26 日 09:35 首轮 103 项原型实点完成，个人、机构负责人、普通成员及五栏导航通过首轮设计验证。此阶段为 Figma 复刻候选定版，不更改原 151 项正式验收登记。
- 代码基线：[PR57](https://github.com/Bill-Billion/jingjing/pull/57) `core/q1-5-unified-20261225`，`e1c6379dbadecdde653b9f6c6e727cf70cc411b6`；UI 独立分支 `ux/v52-figma-replica-20261226`，与支付及运维 PR 分离。只提交 Flutter UI、测试和说明，不提交后端、业务契约、支付桥接、Vue 运维逻辑或真实数据。
- 仅以实际接口原始状态、当前身份和已授权内容渲染。没有接口提供的媒体、状态或费用不编造；真正的真实服务、支付、权限验证与联合验收仍由原版本规则决定。

## 复刻内容与代码对应

|范围|已改或核对内容|源码位置（`frontend_jingjingshangri_app/lib/`）|
|---|---|---|
|共用组件|背景/卡片/主色，Inter+Noto 中国字回退，26/18/14 等文字层次，15 卡片圆角、14 按钮圆角、10 表单圆角；状态色、辅助说明、窄屏换行、可复制完整编号|`account/account_theme.dart`, `account/app_visual.dart`, `trade/trade_widgets.dart`|
|五栏与身份|原五栏选中图、绿标与 68 高底栏；个人、机构身份清晰区分；七组“我的”目录及原入口不删，钱包原读取时机与身份隔离保留|`navigation/app_shell.dart`|
|广场|沿用已获准封面肖像和预览；推荐卡/章节、筛选、城市搜索、功能入口|`plaza/plaza_pages.dart`|
|试镜、通告|保留可约时段、真实价、城市与距离授权、栏目筛选、搜索、活动入口及原办理；精简重复标题；投稿意向|`auditions/auditions_pages.dart`, `notices/notices_pages.dart`, `notices/notices_submission.dart`|
|消息|全部/单频道、未读/待办展示互斥；保留原身份、原快照与核对动作，标记已读不等于完成业务|`operations/identity_notifications.dart`, `operations/notification_identity_card.dart`|
|订单、合同、付款、售后|原单金额、收退款事实与阶段保持；显著金额不拆成两行；订单/付款/回执编号短显示、全值复制；原收银台确认、渠道、重复付款门禁未改|`trade/trade_pages.dart`, `trade/trade_widgets.dart`|
|消费钱包、晶钻、会员|保留实际余额、成长、历史账户、来源、资格、退款和入口；数值完整显示、紧凑卡片，不将会员资格或测试账本冒充真实资金|`wallet/wallet_pages.dart`|
|许可、作品与制作|目录优先书目及真实费用、取消无用营销标题；制作/反馈/原稿标题清楚，原许可规则、授权阅读、制作版本、选择与验收不改|`licensing/license_pages.dart`, `production/production_pages.dart`, `production/fulfillment_pages.dart`, `projects/project_pages.dart`|
|合作者、艺人、项目、商单|明确资料/提交/合作/评价标题与公开商单目录，移除造成大字溢出的旧营销头图，所有合作与发布动作保留|`artists/artists_widgets.dart`, `cocreation/cocreation_pages.dart`, `customization/customization_followup.dart`, `engagement/engagement_pages.dart`, `gigs/gig_pages.dart`, `finance/finance_pages.dart`|
|监护、侵权、隐私、注销、交接|原状态先行，明确办理事项，原记录编号可复制；保留有效监护、未成年限制、原路退款、独审及原期限说明|`contract_six/contract_six_pages.dart`, `privacy/privacy_pages.dart`|
|设置、收藏、反馈、开票|用户可读标题；原表单、附件、历史、重新开启与原单开票、补件/撤回/更正动作仍按原规则|`navigation/app_shell.dart`, `account/account_page.dart`, `support/collections.dart`, `support/support_pages.dart`, `support/tickets.dart`, `support/invoices.dart`|

### 验证记录

- 使用真实 App 内路由 `JingjingShangriApp`，不是静态历史 MainScaffold；以隔离 API fixture 读取模拟记录/已有素材。390×838 正常字号、320×838 两倍字号。覆盖五个一级页面和 22 个业务/状态场景：收银、监护、消费钱包、晶钻、星探、许可目录、许可详情、制作、注销、开票、订单、付款、艺人、数字人、商单、反馈、侵权、权益空态、权益读取错误、设置、机构负责人、普通成员。
- `test/navigation/v52_current_shell_visual_test.dart`、`test/navigation/v52_business_visual_test.dart`。截图可重新生成：`flutter test --no-pub test/navigation/v52_current_shell_visual_test.dart test/navigation/v52_business_visual_test.dart --dart-define=V52_CAPTURE=true`，输出 `build/shots/v52_current/`（本地生成，不向仓库提交测试截图或用户数据）。共用组件与业务完整性同时由原测试集复验，测试仅调整实际显示文案、可点击/查找位置并新增视觉回归，没有删掉原接口/权限断言。
- 实际截图发现的缺陷已处理：中文版字体回退/测试图标缺失、媒体异步未渲染、两倍字体消息标题被挤成两行、钱包折叠后的原读取时机、重复标题与部分可点击范围、付款金额断行、原始技术编号占据页面、商单固定高度头图溢出 187px。以已获准的原数据及同一业务回执为准，不借 UI 改规则。
- 全量静态分析与回归最终结果见下文发布回执。原全量测试中首轮暴露三处回归，修复后前一批已通过 1333 项、1 项原有跳过；新增业务视觉用例后须重新完整核验。

### 验收分层

103 项指设计原型映射及首轮点击证据；五栏+22 个实际路由/状态指本轮代码截图抽查，并非 103 张实机逐像素对照。全量测试通过仅证明已有自动化规则与样本，不能替代未提供的真实服务、外部渠道、真机和原 151 项独立签收。Mac mini 未安装或运行模拟器。仍需对原型与运行版的其余具体状态逐页视觉复核，不将设计或 PR 状态冒充正式联合验收。未合并、未部署、未动真实支付。

## 2026-12-26 10:12 本地发布回执

- 完整 Flutter 回归：**1378 项通过，1 项原有跳过，0 项失败**；追加测试仅做格式和静态分析提示修整，产品源码不变。最终新增视觉与编号复制专项重新运行 47 项（见 CI 及独立回归记录）；正常与大字号截图均实际渲染。
- `dart analyze`：退出 0，无 error / warning，剩 16 条基线历史 info，新增测试无 lint 提示。
- 对所有修改 `lib/` 文件的原、新静态路由/API 字面量集合作差，新增及移除集合均为空；Git 差量只含 App/UI 相关代码、测试、交付说明。行为覆盖以原完整自动测试和同身份读取、原订单恢复断言为准，不靠字符串比较代替权限检查。
- 远端 PR57 仍为草稿；已核 2026-12-26 10:08 Beijing 原分支 head `e1c6379dbadecdde653b9f6c6e727cf70cc411b6` 未变化。差量独立待审，联合环境、真实服务与维护者最终签收仍按原计划。

## 10:26 · 第二批运行版复核

- 对原有 [103 页 V5 页面映射表](../../collaboration/PM03_V5_FIGMA_PAGE_MAP_20261116.csv) 建立单独的 [V5.2 实际渲染对应表](V52_REAL_RENDER_SCOPE_20261226.csv)，不修改原原型或验收台账。直接代表状态 49 个编号、有关联实际状态 23 个编号、31 个编号尚待补本轮运行版截图；许可撤销、支付关闭等严格按当前状态，不冒充公开下架或付款失败。每个编号含多个角色/状态时仍需按原规则检查，不把对应表标记成正式验收。
- 实际 App 路由/状态从 22 扩展至 59，另保留五栏。新增原单未知/关闭、退款与售后、试镜交付、发布规则/类别选择、原公开邀约、投稿与工单终态、受控阅读有效/失效、合同原文、制作需求、共创、结算、参演、发行、登录、实名/授权/数字人/认证补件、公开艺人和现货、已购许可状态、报价、充值门禁、草稿、收藏、制作服务及公开项目目录。每类 390 正常与 320 两倍字号，真实路由及既有隔离 fixture；无任何业务写请求。
- 实测修正：共创介绍卡在 320 两倍字号下原有横向溢出 113px；定制故事编辑器和制作服务页遗留旧色、中文标题/按钮字体缺失，统一当前共享色值及中文字体回退；视频未播放占位改深色、原订单编号全值可复制；付款已关闭首屏明确且保留原单核实；退款明细与项目校验编号可读；通告资格、投稿状态、公开项目标题精简。原回执、资源权限、表单、同记录接口、真实服务限制及原业务逻辑不变。
- 此批定向相关 147 项通过；最终全量及截图复拍回执随后追加。PR59 仍为独立草稿，未合并/部署；第一批远端 8 个检查中 5 个已成功（截至 10:25），另 3 个运行中。新提交的检查应以新 head 为准。

10:28 最终本批本地回执：完整 Flutter **1452 项通过，1 项原有跳过，0 失败**；`dart analyze` 退出 0，16 条基线 info，0 error/warning。仅整理新增测试格式后，重新运行五栏与 59×双尺寸业务状态专项（121 项）。第一批远端 CI 与本批将推送的新 head 分开记录。
