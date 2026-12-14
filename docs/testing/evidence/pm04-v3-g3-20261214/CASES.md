# G3 关键业务与安装包记录

[48 张原图及摘要](screens.csv)按文件标明来源，文件时间和 [HTTP 索引](http.csv) 用 UTC。HTTP 仅保留必要字段，路径按当时路由挂载层记录，去掉查询和正文。Dart 客户端以 apk 标注，vue-or-api 同时涵盖 Flutter Web、Vue 和夹具请求，具体操作以分案说明为准。[smoke.json](smoke.json) 含原表摘要、结果和隔离库退出状态。各样本使用本地 MySQL、模拟短信和隔离交易，未收取真实款项或再次调用火山服务。

## 版本和设备

- 保留 S3-R 初始安装现场。7a733c5b 对应测试包复现自营解析失败。当时已安装的原包发起充值和下单。工作副本仅补现货读取的包以覆盖安装恢复原订单，完成选择余额、支付和退款后回读。67c91636 包再读退款、会员和两条会话，以及原奖项总额。该版本的补偿明细曾失败。
- a5d66bad 包为本次最终 Android 交付，包含后续 REWARD 解析和会话提示。复验使用模拟器 JX_API35、x86_64，正常入口、隔离 SMS 登录、补偿明细、历史订单与原许可、制作合同及项目。未在终版重新付款。工作副本、67c91636 和终版分别记录，图片名中早先的 final 字样不代表最终包，具体见 [版本索引](screens.csv)。
- [安装摘要](android.json) 记录各包 SHA-256、签名证书摘要和冷启动。终版 12.3.1+22，212,341,484 字节，最低 API 24，目标 36，含 arm64-v8a、armeabi-v7a、x86_64。覆盖安装成功，Android 报告 COLD、TotalTime 3468 ms、WaitTime 3476 ms。这是一次观测。
- 离线 Gradle 调试构建。受控本机交付目录为 `deliverables/20261214_PM04_V3_G3/`，仅使用 `jingjing-G3-a5d66bad-debug.apk`。维护者按 JSON 核对文件及签名后，在指定隔离 Android 上同签名覆盖安装。仅在重新启动获准的合成后台后，将设备 tcp:54418 通过 ADB reverse 指向该服务的回环端口。此次后台已关闭，不能凭此包独立连接正式环境。ADB 未发现可用实体机，未在此包复验 Xiaomi、iOS 或真实设备硬件。

## 1. 自营资金与资格

[账本快照](wallet.json) · [充值](mobile/topup-receipt.png) · [初始停留页](mobile/pre-fix-pending.png) · [确认余额](mobile/confirm-fund.png) · [付款后](mobile/order-paid.png) · [全退](mobile/final-refund-order.png) · [许可](mobile/final-license.png) · [会员](mobile/final-member.png) · [晶钻](mobile/final-diamonds.png)

1. 实际 App 在同一合成账户充值 30,000 分，记录 2de7de80。一级会员至 2027-12-14T10:40:48.979Z，资格成长及晶钻均为 0。隔离商户的 SKU 已通过准入、权利及内容审核。未绑定准入时拒绝。
2. 目录下单与原请求重试均返回 200。Flutter 当时只认旧 DIRECT_SUPPLIER，页面未完成，数据库始终只有 064a3378 这笔订单。原解析测试 6 过 1 败。67c91636 保留无 commerce 的旧快照，新增对新受理主体、资金来源、渠道、责任人与收款人一致及审批摘要的校验。错误组合仍拒绝。定向复验 51 项通过。
3. 重新从“我的 → 业务与作品 → 订单与付款”打开同一单，使用自营余额。付款 b5af7627 占用时可用 20,100、占用 9,900。模拟结果由隔离服务选择，APK 确认回读后占用归零。原单可读许可。
4. 售后、独审及模拟退回通过原服务执行，退款 31795517，原付款回自营余额。重复对账两次，最终余额 30,000、占用 0，许可已撤回。未将服务操作登记为网页点击。资格保持，未额外赠分。该数据集未覆盖另一笔充值退款造成的降级。
5. 保留目录合成预览的 503 和付款占用后、对账前风险预览 409（充值和创建付款之前均为 200）。stock-seed 使用占位字节，未在该单取得可播放视频，不能由成功下单推断预览可用。风险预览和交易明细分列，支付结果以原单、余额和占用快照为准。

## 2. 撮合及撤回

- 试镜 31dbdb4a。合成已审邀约后，艺人从 [Flutter Web](aud/decision.png) 接受。旧页面曾把互认提示成“已核实付款”。67c91636 分开处理无收银预约和历史付款预约，未付款关系不出现旧补款行为。[发送](aud/offer-sent.png) → [Android 回读](mobile/final-appointment-message.png) → 标已读 → [取消](mobile/final-cancel-result.png) → [历史消息](mobile/final-thread-after-cancel.png)。交易和会话相关定向复测合计 91 项，与其他测试有交集。
- 商单 afeb0bcf 是互认记录，未自动建立交易订单。正式测试夹具办理投稿和互认，校验无关管理身份拒绝。夹具发出首条消息，Web 实际回复并回读，[Web](notice/current-buyer.png) 与 [APK](mobile/notice-thread.png) 同案，Android [撤回](mobile/notice-withdraw.png) 后旧入口 409，[Web](notice/after-close.png) 不再显示发送。a5d66bad 将不准确的“尚未完成买方确认”改为受限说明。原案已撤回，保留旧文案截图，不冒称改后同案重拍。
- 素材权限另继承 auditions-delivery-options、auditions-delivery-staff、conversation-video 集成测试。互认前材料不可枚举、六照和视频分列、选择与提交校验、权限变化后私有读取受限。见 [S3-R 复测](../pm04-v3-s3r-20261214/targeted.json) 及当前 [CI](ci.json)。取消案只覆盖实际到达的节点，未用另案充当同一预约的履约。
- 部分页面调试登录触发模拟短信 429，未关闭限流。旧 Web 构建在隔离环境加载外部资源有超时，使用本地资源构建接续。未开放公网。

## 3. 合同与制作

- [继承的报价、金额及实际提交](../pm04-v3-s3r-20261214/contracts.json)。合成已受理故事后，Vue [报价](prior/direct-quote.png)与独审、Flutter [接受](prior/assisted-confirm.png)，外部 [签署凭证](prior/sign-review.png)及 [首款凭证](prior/first-review.png)独立核验。外部实收和自营付款分开。prior 下为 S3-R 原图，分别对应原回执的模式和订单。
- [G3 独立项目](handover.json) 使用原业务服务和合成夹具建立合同、模拟首付、本人授权、项目审核、开工及待收讫清单。订单 1a94bee3，制作项目 10f08803。终版 APK 从订单读到同一项目，[渠道净收 30.00 元、总额 100.01 元、外部核验 0](mobile/g3-film-money.png)。[合同仍为尚未签署](mobile/g3-film-contract.png)与“开工依据已审核”分别展示。项目审核采用合成核验条件，付款不能替代真实签约或权利凭据。
- 制作方从 Vue 的项目路由登录，在实际受派组织下，[下载已授权原件](project/before-receive.png)，1,375 字节与夹具 SHA-256 完全相符，页面提交 [RECEIVED 第 2 版](project/received.png)。Android [项目详情](mobile/g3-film-fulfill.png)读取制作中、等待剧本、0/4，无正式交付。后段沿用 S3 两个独立交付案，不联接成同笔订单。

## 4. 历史权益与权限

- [MCN 同一历史单](legacy-order.json) e6561c1e 由原版受控历史夹具写入并升级。Vue 员工个人视角 404，切换原机构能读 [100 分、应计 16](staff/staff-1.png)。历史规则退 40 后 [净 60、应计 10](staff/staff-partial.png)，原许可 [仍可读](mobile/g3-partial-keep.png)，受控下载摘要相符。终止合作后原指派重放拒绝，[员工列表无原订单](staff/staff-ended.png)，所有者历史保留。剩余 60 退清，应计归零，原件请求 409，APK [许可已撤回](mobile/g3-prior-revoked.png)。退款及合作结束使用原服务和 HTTP，终版设备与 Vue 核状态。
- [存量奖品](remedy.json) 只在历史版本产生 1 次合成中奖，升级后新抽奖被拒。以到期情形办理 [补救申请](prize/after-remedy.png)。Vue 独审原先上传审核员个人凭据，得到 PRIVATE_MATERIAL_NOT_READY 409。039692ff 让审核员按本案、原奖项及库存关系 [选择原权属证据](prize/fixed-select.png)。分页有限，材料类型和权属仍由服务端核校。原申请 ef1dcc05 [复核成功](prize/fixed-result.png)，权益 239d8154 变为 POINTS_RETURNED，100,000 − 300 + 600 = [100,300 晶钻](mobile/final-prize-balance.png)。
- 同一账户 [流水原失败](mobile/final-prize-journal.png) 对应 /records 200，客户端漏读 REWARD。a5d66bad 要求免费来源、有来源摘要、支付及退款金额均为零。新增测试第一次因测试对象的 Map 类型不符失败，修正样本后影响范围 108 项通过。原账户终版重登触发 429。另用独立账户的合成补偿验证终版 [权益奖励或补偿 600](mobile/g3-credit-lot.png)，未再开新抽奖，不能作为原账户明细重登证据。
- 私有资料拒读和清缓存继承 [S3-R 浏览器回执](../pm04-v3-s3r-20261214/browser.json) 的独审撤权、退出清 Blob、同机构非所有者及外部身份拒读。本次新增旧许可撤回和员工权限读回，未关闭隐私原案或代办真实删除。个别奖品状态仍出现内部枚举，留交互清单。
