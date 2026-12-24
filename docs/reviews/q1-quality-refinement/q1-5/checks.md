# 验收证据读法与专项复核

[总览](../Q1-5.md) · [26 项](issues-final.csv) · [151 项](acceptance-151.csv) · [回归](local.json) · [原登记](../../../testing/FULL_BUSINESS_ACCEPTANCE_20261028.json)

## 证据口径

逐号匹配 133 项及 18 项补充，沿用[原始条款及 V3 决议](../../../pm04/v3-20261213/JJRS_首发需求修订决议_20261213_V3.md)、[S2 代码路由](../../../pm04/v3-20261213/S2_151_IMPLEMENTATION.csv)、[S3-R 证据](../../../pm04/v3-20261213/S3R_151_EVIDENCE.csv)、[Q1-0 逐项索引](../requirements.csv)和[原始问题](../issues.csv)。V3 保留 43、修订 98、暂停新增 10。暂停新分账、返佣或抽奖时保留旧权利、合法退款和已形成义务。26 项处置表保留旧的问题、路径、证据与决策列，现行结论以“本轮状态”和最右列为准。问题表证据路径相对上层专项目录。

- A 给出源码或设计来源。仅有设计引用不能判实现。B 按实际运行范围索引自动化。C 记录有关隔离分项。D 给出能对上同一案例的端侧操作。E 为历史设备实测，F 为真实服务回执，G 留给正式验收。空白为本轮未附该级直接证据。各级独立，关联到问题不表示覆盖整项。前序模块、组链缺口保留原时点，更新见本轮分项与服务表。
- 45 个编号直接关联问题或修整证据。仅提请负责人考虑两项是否可由未运行登记到部分，不自动更改。28.01 要求五栏实际接线、详情返回及旧地址处置。本次 PR15 已实走五栏、旧许可与返回，缺所有旧深链和设备系统返回。28.02 要求规范、旧图册、导航测试和实现说明同步。现有五栏断言与真实构建一致，尚缺全套 AGENTS 导航段和旧图册同步证据。其余沿原登记，原 07.04 通过范围不外推到达人费例外。
- 真实旧数据库快照缺失，001 等价性用例仍跳过。235 版合成升级夹具与 238 版隔离恢复不能替代。历史授权附件缺合法样本，现行合成附件、失权及摘要异常通过不替代旧附件迁移。需来源、脱敏许可、版本、引用关系及预期可见范围，独立环境只读对照后销毁工作副本。

## 关键回归追溯

|边界|继承与本次检查|不能推定|
|---|---|---|
|艺人和创建|[首次问题](../Q1-1.md)、[App 旅程](../q1-2/journeys.md)、[乱序与切换](../q1-4/cases.md)。Flutter artists 目录在全套中执行，区分业务列表降级和本人失权，确认当前名称|未用真实人员重新认证|
|肖像、声音、作品|[授权同案](../q1-3/walkthrough.md)及 Flutter artists、licensing，Vue 身份与附件失权，PR15 旧许可入口|一种用途不替代其他用途，旧真实附件待补|
|故事|[卡片](../q1-1/cards.json)、[补件](../q1-2/stories.json)、[双端受理](../q1-3/cases.json)，Flutter customization 与 Vue 业务检查|本轮核对投影和测试，未重新发布|
|互认及撤回|[双方记录](../q1-4/browser.json)，V3 notice、audition、本次 Flutter gigs/notices 与 Vue 脚本|不自动签约、开工或开放全量会话|
|定制与制作|[规则及验收](../q1-4/cases.md)，Vue trade、production、Flutter production 与远端人工视频回归|规则退役拒写，独审不替客户验收|
|交易及退款|[合成退款](../q1-3/walkthrough.md)，本次 PR50、受控付款、外部凭证及取消套件。PR15 旧款未追认为平台实收|第三方付款、审核费及真实退款未放行|
|星探与余额|V3 commerce、自营来源、Flutter wallet、Vue 和后端主回归|保留原有效充值周期及历史权益，未开储值|
|隐私与历史|[本次 PM01](privacy.json) 实际 App 组件、Vue、同库同文件，含失权、内容替换和不确定响应恢复|合成前置、预建登录、系统保存弹窗模拟，非正式留存或供应商删除|

## 本机执行记录

- 受测提交 d9980382，回环 MySQL 33316。后端 node --test --test-concurrency=1 执行 v3-audition、v3-commerce、v3-contract-cancellation、v3-notice、alipay-controlled、pr50-alipay、volc-controlled、volc-content-moderation、volc-identity-two-factor。仅隔离测试与本地传输替身。主回归及 HTTP 批量在同提交远端执行。
- Flutter 全量不传目录。1,331 通过，1 跳过。pm01_live_copy_test 缺 JX_PM01_APP_FIXTURE 时按原条件跳过。另由 scripts/pm01-w01-w09-browser-check.mjs 创建合法夹具传入，18 步通过，临时库及服务清理。浏览器脚本仅在临时副本调整工作目录和证据路径。PR15 使用 --only-display，短信为合成服务，3 项通过。
- flutter analyze --no-pub 返回 1，共 16 条 info，其中 15 条大括号和 1 条函数声明风格。无 warning、error，详见 [local.json](local.json)。CI 指定目录分析共 9 条 info，两次范围不同。Flutter Web 使用本地 CanvasKit、回环 API 和测试构建，Wasm dry run 成功，不推定正式 Wasm 上线。
- Vue 默认相对地址 npm test 首跑 tools/test-stock-media.mjs 的 settle 在 50 轮异步等待内未满足条件。单跑 15 项和原命令完整复跑均为 0 退出，未改源码、等待条件或断言。保留偶发风险，不据此认定根因。npm run build 在回环地址运行 vue-tsc --build 和 Vite，均成功，分块超过 500 kB 提示仍在。无正式交付产物。

## Android 静态核查

applicationId 为 `com.jingjingshangri.jingjingshangri_app`。android/app/build.gradle.kts 保留正式签名配置读取及 PKCS12，受控 alipayControlledTrial 需要正式签名且限 release，alipayAppSandbox 仅 debug、包名带后缀，两者互斥。原生 SDK 15.8.43 按变体装配，无 SDK 保留关闭分支。应用身份须核服务端企业配置、原单和签名，不能只看桥接类名。pm04NativeIdentitySdk 外置 3.5.0 AAR 校验摘要，保留 nativeIdentity 和 noNativeIdentity。主清单有网络、相机、图片及存储、粗定位等原权限声明，保留原明文流量属性处理。与 main 比较主清单无差异，未读取或重签私钥，未实际合并清单、构建 APK 或测试 iOS。下一阶段再核最终包指纹、目标地址、原生唤起和系统权限。
