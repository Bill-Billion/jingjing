# 外部服务、内容与部署交接

[审查入口](../Q1-5.md) · [逐项状态](services.csv) · [验收关联](acceptance-151.csv)。本次只读核查，不把历史回执当作当前调用授权。

## 现场与候选

- 12 月 25 日通过 jjops 严格核对主机。上海 ECS 上 jj-api 活跃，工作目录指向 bbe23c26。Node 22.24.0，MySQL 客户端 8.4.13。mysql、nginx 和 jj-db-backup.timer 活跃。常规 PATH 找不到 ffmpeg，独立 volc-media 下 ffmpeg、ffprobe 均为 6.1.1。部署需显式核实运行账号、路径与编解码器。
- jj-api 只允许回环。jj-volc-api 工作目录 volc-reviewed，默认拒绝并有限放行，当前 inactive，上次已知受测代码 e24c0cbe。jj-s5-preflight 未运行。未取得受限目录读权，没有提权或读取密钥，不能逐文件比对现存程序及 /etc/jingjing 下实际配置。
- 12 月 23 日受控回执记录 api.jingjingrishang.com 对外仅 GET /health、POST /api/v1/trade/notifications/alipay，80 仅证书挑战。压缩备份曾在独立库恢复、核对 202 张表和 238 项 APPLIED。未连接现网库，历史结果不证明无漂移或生产 PITR、对象灾备可用。
- 候选 `d9980382dc66d6b53e79da1f66b963b9148dc5b2`。API 0.31.86-rc.1，末迁移 0238_trade_verified_evidence.sql，相对 main 无迁移变更。版本号相同仍有契约差异。新增 GET /api/v1/trade/customization-rule-options 要与 Vue 同版，按组织与受理权限过滤并翻页，规则退役拒写。Flutter 登录、工单、本人资料及故事快照也要与同版服务联查。

## Q1-03　旧批准文件必须迁移

只读检查服务器上 12 月 24 日送审脚本字段名。旧脚本包含 package_ends_at、expires_at、quota、samples 和 limits，未见 billing、service_status 或 budget_fen。后付费不能再用免费包期限代填。**未能读取受限批准文件，当前是否已替换仍待核实。**

|配置|[FREE_PACKAGE](FREE_PACKAGE.disabled.json)|[POSTPAID](POSTPAID.disabled.json)|
|---|---|---|
|billing.basis_ref|真实包、计量和余量证据|服务已开通及费率依据，service_status 须 ACTIVE|
|金额|budget_fen 为 0，禁止 service_status|正整数分，每样本 max_cost_fen 不得超额|
|期限|必填七项 package_ends_at，按最早到期提前 24 小时与内部截止取早|禁止 package_ends_at，另设带时区内部期限|

两份示例为禁用草稿，截止已过、实例与摘要占位、1 分仅演示类型。用候选 parseProductionApproval 离线核对原件拒绝、仅在内存切换状态时结构有效但已过期、缺 billing 时拒绝。未签发批准文件。

1. 运维对照 .env.example、mysql.env.example 和实际注入项，禁止沿用开发默认。按[受控准入说明](../../../operations/PM04_S5_VOLC_CONTROLLED_20261223.md)分开主进程、试付和独立回环 3106、jx_volc_validation。确认实例 UUID、能力、当前配置摘要与真实回执登记。缺 PRODUCTION_VERIFIED 时保持关闭，不能修改沙箱标记冒充。supplier-v2 合同文件与 VOLC_CONTENT_PRODUCTION_APPROVAL_FILE 分开核验。
2. 只读核对 volc_content_trials 的 approval_id、config_revision、totals、样本及查询记录。早期 8/11 与上海四次回读分属不同批次。旧批配置不符会拒绝，有历史用量且缺 reserved_cost_fen 时禁止按零处理。核对账单、失败、未知与未结预留，不换号绕限或清账。确需新批次，先扣除所有未结预留再由负责人批准净额度。
3. 对齐 app_id、evidence_ref、内部时限、样本摘要、七项 quota、分项 debits 和 query_costs_included 的真实依据。受控上限 11 个样本、11 次送审、每件 8 次查询，once_per_sample 必须为真，实际取业务授权与代码限额中更低者。原测试包、20 元预算均不自动续用。受控验证先预留再调用，未知结果先查原任务。停用后撤临时许可，核对计量与账单，保留旧回执。
4. 历史 [TOS](../../../operations/PM04_T2A_TOS_ADAPTER_20261207.md)、[四类审核](../../../testing/evidence/pm04-t2b-volc-first-20261208/RESULT.json)、[定妆照](../../../testing/evidence/pm04-t2b-seedream-20261208/RESULT.json)、[双端领取](../../../testing/evidence/pm04-t2b-seedream-20261208/UI_READBACK.json)、[上海回执](../../../testing/evidence/pm04-s5-volc-20261224/RESULT.json)对应服务表 TOS、AUDIT、SEED。Q1 计量影响送审准入，未替换存储与生成实现。旧三图与上海新图非同案，不以机审替代独立复核。

## 其他接口及设备

- ID、NATIVE 见[二要素](../../../operations/PM04_T2C_ORDINARY_IDENTITY_TRIAL_20261208.md)与[原生核身](../../../operations/PM04_VOLC_NATIVE_IDENTITY_20261208.md)。SMS、SIGN、PUSH 见[既有台账](../../../operations/EXTERNAL_READINESS.md)。后续再安排本人同意、成年白名单、USB 调试、ADB 识别与按需构建的受控测试包。短信、二要素、活体独立核权和限次。普通实名不自动要求刷脸，活体用受限角色、短期凭据及服务端最终结果。保留原年龄、隐私和近期登录门禁。电子签及推送暂停。
- PAY 的 [PR51 旧记录](../../../collaboration/ALIPAY_CONTROLLED_20261223.md)保留 40006。12 月 23 日本地《S5_施工回执》《S5_公网与支付前置核验》更新为企业基础应用 `2021007135669505`。未签发单号查单与退款查询均验签并返回 40004 / ACQ.TRADE_NOT_EXIST，早期账日拒绝，后续账日取地址成功，未下载。无支付或退款。受控试付要求独立测试库、禁模拟及沙箱、批准人、企业 PID、主体 UUID、SKU、回调、正式包及金额摘要、订单数和总额限制。只允许已核准 STOCK_VIDEO。另取商品、售价、销售权、退款条件、买家与资金授权。营销片、达人费、储值均不能替用。原生调起、退款到账与对账待验，其他收费业务独立准入。

## 内容及业务待决

- [字段索引](story-fields.csv)按序比对 20260925 工具包 V3 发布输入与[隔离数据](../q1-1/cards.json)的字段键、类型和必填标志。婚礼 16、长辈 18、创业 20、重聚 15、成长 11。Flutter 与 Vue 读取投影摘要相同，五案均补件再受理，婚礼卡另证 v1 草稿保留、v2 读取。索引版号只指隔离版本，原输入文件受控保管。
- 运营定稿并获环境授权后核对目标库与同义类。摘要相同跳过，新类从 v1，变更新增下一版。CUSTOMIZATION_TEMPLATE_PUBLISH 岗经 repo.publishTemplate 分项提交，留 operation_key、template_version_id、摘要和 TEMPLATE_PUBLISHED 审计。未知结果先回读再用原键恢复，版本冲突重查。Flutter 经 customization-categories 与本人草稿，Vue 在 /operations/customization/mine 和 /operations/customization 办理，未发现模板批量发布按钮。发布前复核附件、旧版草稿、补件、拒读及再受理。错版暂停后续项，旧版快照复核后作为更高版本重发。首次无旧版须先落实隔离及撤回入口，禁止删模板或修改旧单。
- 爱情微电影、长辈人生回顾、创始人创业史分别建议在婚礼、长辈、创业类填写前展示，当前无专用发布位。待甲方终片、封面、权利期限、渠道与展示范围、内容审查。三段原素材未发布、未建商品。
- [达人费七情形](../q1-1/fee.md)由业务与法务分别裁定已付未审、开审未完、完成未过、平台无法履约、本人撤回、重复或错扣、历史合同。按实际履约与责任定退费，保留 10 元、原资格与独立救济，未决禁收。

## 后续部署与回滚

1. 从本次交付头单线派生。外部服务完成后重核 main 与并行提交、契约、锁文件和迁移，在最终树做 CI、设备与业务验收。维护者另审保留历史的推广路径。PR50–56 的已有提交不用重引，保留分支、草稿及 S4 回执，是否关闭另定。
2. 发布窗口先核资源、TLS 续期、Nginx 白名单、日志轮转及脱敏、数据库 TLS 和最小权限。记录服务版本、配置摘要、备份最近成功和异地副本。停写停任务，核对数据库、迁移摘要、对象版本及恢复点，验证副本可恢复。
3. 获部署授权后按锁安装，逐项核验历史迁移，只执行审定增量。出站仅核准端点，支付与火山隔离。先回环健康及就绪检查，再验 Vue API 源、Flutter JX_ACCOUNT_API_URL、受控登录、规则选取、撤权、原单、幂等、私有读取、任务关闭及拒付。独立确认后台单实例和重试边界。
4. 失败先停调度和写入，保存未知回执与日志，切回上一套兼容程序和配置。未接纳新写入可按授权恢复停写点。已有新写入先旁库时间点恢复，逐项核订单、支付、授权与对象，再审批补偿和切换。不破坏性降级，不重发未知订单。生产 PITR、对象灾备、真实脱敏旧库和授权附件仍需验证。
