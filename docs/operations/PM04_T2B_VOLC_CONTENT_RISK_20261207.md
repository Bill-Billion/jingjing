# PM04 T2-B 火山内容风险识别适配与试用计划

截至 2026-12-07，项目方已确认「晶晶日上」应用 APPID 为 `1094477`，测试包标示有效期为 2026-12-07 至 2026-12-20，文本、图片、图片 OCR、独立音频、视频画面、视频 OCR、视频音频共七项，后付费已生效。方案以 TOS 候选 `5c71bf0c`、API `0.31.83-rc.1` 和 229 项数据库迁移为基础。当前完成源码、公开文档及 SDK 核查，真实调用为 0，七项试用包的余额、到期时刻、场景和回执待核。

## 1. SDK 已核实的接口

服务地址为 `https://riskcontrol.volcengineapi.com/`。按 SDK 使用火山 OpenAPI 的 AK/SK 请求头签名，签名服务 `BusinessSecurity`，签名地域 `cn-north-1`，保持服务端时钟同步。TOS 对象实际在 `cn-shanghai`，两处地域各自配置。复用项目已装的 `@volcengine/openapi` 通用签名能力，使用审核专用凭据和显式 Action 白名单，关闭计费提交的 SDK 自动重试。凭据通过本机受限目录交接，审核 AK/SK 与短信、TOS、方舟分别使用。APPID 用于定位应用。请求签名由审核服务专用凭据完成。
[官方 Python SDK 接口表](https://github.com/volcengine/volc-sdk-python/blob/fab11017f59125222276b657c6efa5f0b1d93a61/volcengine/content_security/ContentSecurityService.py) · [火山 OpenAPI 签名机制](https://docs.volcengine.com/docs/cp/signature-mechanism?lang=zh)

| 模态与用量 | 提交 | 结果与配置核对 |
|---|---|---|
| 文本 | POST `TextSliceRisk`，`2022-11-07` | 同步回执。官方 Go SDK 同时发送 Query `aid` 与 Body `AppId`。使用应用下启用的文本场景，核对原文参数、字数和编码上限。 |
| 图片、图片 OCR | POST `ImageContentRiskV2`，`2021-11-29` | 同步回执。用一张带合成字幕的图分别核对视觉和文字覆盖、各自扣量。按场景启用已领用能力，核对是否需要分场景调用。 |
| 独立音频 | POST `AsyncAudioRisk`，`2022-04-01` | GET `GetAudioResult`，同版本。核对测试场景、取件字段、处理状态和音频详情。 |
| 视频画面、视频 OCR、视频音频 | POST `AsyncVideoRisk`，`2021-11-29` | GET `VideoResult`，同版本。优先使用同一已获准场景对同一条短片核三项，验证实际覆盖、扣量及无音轨处理。 |

官方 SDK 的提交外层是 `AppId`、`Service`、`Parameters`（JSON 字符串）。音视频查询的 Query 是 `AppId`、`Service`、`DataId`，由项目在提交前固定 DataId。场景在控制台以 `bizType` 标识，`Service` 与 `Parameters` 内业务场景字段如何填写、字段大小写及分模态的取件参数，以本应用的控制台样例为准。公开 SDK 的示例未给出 `Parameters` 明细，官方链接的产品接入手册跳转至飞书登录。需要服务方可读的接口页或脱敏样例来确定这些字段，以及成功、处理中、失败、结果过期和重复提交的业务码。
[官方 Go SDK 操作表](https://github.com/volcengine/volc-sdk-golang/blob/e4092ef3fa45c79048f143f9cd971a784d9535ec/service/businessSecurity/config.go) · [请求及回执结构](https://github.com/volcengine/volc-sdk-golang/blob/e4092ef3fa45c79048f143f9cd971a784d9535ec/service/businessSecurity/model.go) · [查询参数与文本 aid](https://github.com/volcengine/volc-sdk-golang/blob/e4092ef3fa45c79048f143f9cd971a784d9535ec/service/businessSecurity/wrapper.go) · [官方视频提交示例](https://github.com/volcengine/volc-sdk-python/blob/fab11017f59125222276b657c6efa5f0b1d93a61/volcengine/example/content_security/example_video_risk.py) · [官方手册入口](https://docs.volcengine.com/docs/ark/content-safety-guardrails?lang=zh)

## 2. 上海私有 TOS 与视频送审

- 上海 `jingjing-private` 延用私有桶、阻止公开访问和既有对象读权。官方 TOS 桶级存量、增量内容审核目前仅开放北京邀测。项目采用应用逐件发起审核的路线，控制台保持桶级扫描关闭。
  [TOS 内容风险识别适用区域](https://docs.volcengine.com/docs/torch-object-storage/overview-of-content-risk-identification?lang=zh)
- 取件首选在服务方确认支持后，由后端根据已登记的业务文件签发短期 HTTPS GET，仅限对应对象，传给 TOS 外网入口。签发前核对测试允许名单、对象及内容摘要、源权限和配置快照。以服务方实际拉取时限确定 TTL，沿用现有 900 秒上限。验证签名 URL 保留 Query、能完成 GET/Range、过期拒绝及匿名拒绝。若服务方明确支持服务身份读私有 TOS，再单独核对授权主体、对象路径和地域。若文档要求独立 HEAD、较晚拉取、额外存储或无法取件，先用无敏感信息的小样复现并提交明确缺口，保持原权限边界。已签 URL 在失效前仍可能被使用，撤权必须立即停止新签发和业务读取，现存短链接依 TTL 失效。签名 URL、OCR 原文及完整请求体只在受控范围内使用，避免进入业务日志、前端、Git 或通知。
  [TOS 预签名及有效期](https://docs.volcengine.com/docs/torch-object-storage/url-contains-a-signature?lang=zh)
- 当前 TOS 配置审计仍显示缺 `TOS_ACCESS_KEY_ID`、`TOS_ACCESS_KEY_SECRET`，真实桶尚无本地验收回执。TOS 的读写调用、容量和可能的外网流量单独计费，审核资源包仅用于对应审核服务。媒体试跑前须核对 TOS 可抵扣资源或获准费用。
  [TOS 计费概述](https://docs.volcengine.com/docs/torch-object-storage/Billingoverview-2?lang=zh)
- 现有业务上传上限为 MP4 过程稿 500,000,000 字节、成片 2,000,000,000 字节。SDK 只提供接口及回执结构，当前未核实本应用点播接口的单件上限、时长、编码、分辨率、音轨、抽帧、拉取时限和限制单位。先以 H.264/AAC、8–12 秒的小合成 MP4 核三项能力，另用无音轨合成 MP4 验证音频不适用的明确回执。正式文件继续用 `ffprobe` 核容器、时长、流、实际音轨，并按两个上限中的较严者预检。若原件超服务方上限，按现有业务门禁保留待审批。覆盖完整时段的分段方案须另行核准，短预览只代表本件预览。

## 3. 现有后端需要的接入点

| 现有位置 | 最小调整 |
|---|---|
| `src/modules/media/moderation-provider.js` 与 `src/worker/main.js` | 在现有审核提供方接口下接入火山文本、图像、音视频提交和查询。复用服务验证记录，配置摘要绑定 APPID、场景版本、凭据及取件配置。 |
| `src/modules/media/service.js`、`policy.js` | 当前审核启用判断与任务登记包含固定的 `aliyun-green`。新任务按获准策略及当前提供方身份写入。原任务、审核回执与策略摘要保留历史归属。切换前核同一策略摘要下的资格和交付门禁，已有审核回执适用性变化逐件标记。旧任务不会由新提供方自动重发。 |
| `src/modules/phase3/portraits.js` | 定妆照审核及原图重审走新提供方。重审任务当前固定 `aliyun-green`，随批准的提供方配置调整。机审后继续由原运营岗位审核，通过后才按原规则交付及公开。 |
| `platform_jobs`、`media_tasks`、现有独审入口 | 保留队列租约、原审核策略、文件 SHA-256、权限和人工复核。老的 legacy 火山审核骨架没有真实接口，继续保持其原有兜底职责。本次适配入口集中在现行媒体与定妆照管线。 |

异步任务提交前持久化供应商、APPID、场景、文件版本、SHA-256、稳定 DataId、预留额度与请求状态。响应丢失时记录未知状态，用同一 DataId 查询和核账。一次 GET 未找到仍保留未知状态，待完成有界核对。后台重启、重复或乱序回执都按同一任务接续。轮询先行，无需启用公网回调。查询阶段继续复核文件权限、策略版本与源摘要，使用提交时的已验证媒体信息，避免每轮重新下载大文件。最终只保存可审计的供应商请求号、决策、各项覆盖、必要标签和摘要。

回执需验证供应商业务码、RequestId、原 DataId、当前来源及必需检查项。通过、拦截、建议复核分别对应平台机审 PASS、REJECT、REVIEW，由本应用实际回执确认供应商字面值。处理中、取件失败、超时、空结果、覆盖不明和未知状态保留待处理或人工复核。带音轨视频的音频结果缺失不能判为通过。有些接口可只返回风险片段，只有在服务方明确对应模态已执行并正常结束时才计入覆盖。图片 OCR 没有命中文字与 OCR 未执行分别记录。原有独立审核、退回、补件、长文本全文复核、正式交付门禁、现行合成标识仍按原规则办理。AIGC 识别、审核专家和自动删除功能在本次范围之外。

## 4. 本次试用的额度与退出

1. **先确认抵扣与硬上限。** 按七个计费项分别登记控制台剩余额度、单位、抵扣范围、精确到期时间及是否共享。确认扣量按次、张、帧、时长等哪个口径、向上取整和失败／查询是否计费。优先由甲方确认是否能按应用关闭超额后付费或设置服务侧硬上限，同时保持试用包可用。若无法隔离后付费且无法证明本批各项余额覆盖最坏用量，则该项预算为 0。云端账单预警仅用于核对。
   [火山业务安全计费](https://docs.volcengine.com/docs/business-risk-identification/billing-service?lang=zh)
2. **按最坏成本先扣本地预算。** 在独立测试运行中仅处理明确允许的合成样本，初始并发 1。每次实际请求前按七项同时锁定额度，任一项不足或到期即停止，保留已用、预留、未知和安全余量。共享同一试用包的其他用量、账单延迟及 TOS 的读写和流量分别计入边界。结果未知仍计占用，只有实际对账确认未扣时才释放。达到截止时连查询和后台重试也停，未收回的任务继续保留。
3. **首轮目标为 11 次以内的提交。** 文本最多 4 条，图片最多 3 张，独立音频最多 2 条，视频最多 2 条。图片及视频允许同时消耗相应 OCR 和音频包，计量上限按确认的单位另算，11 次只是提交次数上限。首条每类先取正常回执并核对控制台抵扣，再发送其他允许样例。短片建议 8–12 秒，未知提交、错误场景、跨权限、到期和重复确认优先在隔离模拟中检验。真实查询初始拟每 15 秒一次、每单最多 8 次，待核实频率及计费后启用。
4. **提前停发。** 方案拟将本机试用硬截止设为北京时间 **2026-12-19 00:00**，若服务方实际最早到期更早，则至少提前 24 小时停发。到点关闭审核试用运行入口和定向测试凭据，撤销临时对象读取授权，核订单使用明细和 TOS 账单。同批收尾仅核对已产生的回执和费用。到期后保留在人工队列的业务，等待下一次明确授权。

## 5. 开测前一次性交接与验收

项目方或服务方提供可读取的文本、图片、独立音频、点播视频接口页或脱敏请求/响应样例，带上该 APPID 下已启用的场景 ID、能力开关，七项用量余量、计费单位及精确到期时间。点播样例需覆盖媒体规格、取件要求以及提交、处理中、完成、失败、重复/查无结果。通过本机受限路径提供审核专用 AK/SK。TOS 私有读写额度及真实调用另按已约定授权。获准后逐模态记录 DataId、请求号、源文件摘要、终态、各项覆盖与抵扣结果，核对一条实际业务的原人工复核及审批。先完成离线回执和额度测试，再进入小样，定向验证结束即停。
