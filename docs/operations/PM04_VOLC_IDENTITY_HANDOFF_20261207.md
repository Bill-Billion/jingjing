# PM04 火山实名与活体接入交接

## 首批审核准备期间的实名接续核对 · 2026-12-08

项目方确认二要素 500 次包用量为 0、到期显示 12 月 20 日，app-server 已挂载业务安全 OpenAPI 策略。V2.1.0 的合成测试已复验。当前产品 App 的 `/identity` 入口路由到 `ArtistPeoplePage`，其服务端结果要求真实活体和已验证手机号。旧 `/api/identity/submit` 指向历史 SQLite 服务，当前个人核验主动拒绝采集与提交。

本轮维持这两处门禁。普通用户二要素按当前 MySQL 账户独立接续，需要落在普通实名的产品入口，按本人会话提交，写入独立核验结果及供应商请求号，禁止把它写成艺人核身、成年交易资格或监护状态。提交前须有合规测试身份、敏感信息告知及授权，超时沿原请求保留未知结果。现有接入缺口是普通实名的现行页面与账户接口，旧入口和艺人入口均不能直接承载。真实二要素、有源活体及短信本轮调用均为 0。

## 二要素正式契约核对 · 2026-12-08

身份要素标准接口 V2.1.0 第 4.1 节及回执状态表已取得，补全下方历史缺项。现代后端二要素提供方使用 `AppId=1094477`、`ElementVerify` 2022-04-13、`Service=idcard_two_element_verify`。提交姓名、18 位证件号和秒级时间。外层 `Result.Code=0` 且 `Status=10001` 才判一致。`10002` 为不一致，`10000` 为查询失败。未知状态保持无结论。回执仅输出归一化结论及供应商请求号，失败不自动发送第二次。 [火山官方 Go SDK 操作表](https://github.com/volcengine/volc-sdk-golang/blob/e4092ef3fa45c79048f143f9cd971a784d9535ec/service/businessSecurity/config.go)

上述契约已用合成回执验证。提供方默认无外部传输，普通实名用户入口尚未挂接。下一步需确认 app-server 授权及凭据归属、合规测试身份、二要素套餐余量及计量、独立真实调用授权，并按现行 MySQL 账号流程接续原请求与结果落库。原单查询能力仍待服务方确认。有源 H5、STS 和艺人准入继续按下文独立核定。

## 当前资源和使用范围

以本轮甲方资源说明为准。业务安全应用 APPID 为 1094477。现有 app-server 的受控凭据暂用于短信、内容审核和后续实名。实际 IAM 策略归属及生效范围待核。私有存储继续使用 jingjing-tos，图像生成继续使用 jingjing-seedream。复用现有账号和已开通产品。技术准备期间真实身份核验和收费调用保持关闭。

| 服务 | 甲方已确认的资源 | 使用场景 |
| --- | --- | --- |
| 身份二要素 | 500 次测试额度，2026-12-20 到期，后付费已生效 | 只在有普通实名要求的业务步骤提交姓名和证件号，核实二者一致。待核实当前余量、精确到期时间和超量计费。 |
| 身份认证（有源比对） | 试用，1 QPS，次数及期限待核 | 艺人等需要本人身份确认的场景，使用一次完整活体及权威源人证比对。 |
| 图片静默活体 | 试用，1 QPS，次数及期限待核 | 仅用于确有需要的辅助检查。结果不能单独授予实名、成年或艺人准入资格。 |

同一次艺人有源核身按完整流程直接办理。二要素和静默活体不再作为默认前置调用。用户登录仍按既有账号流程处理。已建立的年龄边界、监护和未成年人权益义务继续执行。

## 已核对的接口和上线路径

- **二要素。** 火山业务安全公开资料可确认该产品为身份要素核验服务，接口通用说明提供签名、SDK 和 AppId 口径。当前未取得 APPID 1094477 的可执行业务协议，包括实际 Action、Version、Service 或 bizType、请求及业务结果码以及超时后的查单能力。仓库旧 services/providers/volc/idVerify.js 只归一化一致、不一致和无结论，实际调用仍为骨架。旧 routes/identity.js 的个人实名入口保持封闭。后续在现行 MySQL 账号流程登记普通实名证据及保留时限，不能直接迁用旧 SQLite 的实名状态。 [接口通用说明](https://docs.volcengine.com/docs/Businessriskidentification/Interfacedescription?lang=zh) · [身份要素服务条款](https://docs.volcengine.com/docs/business-risk-identification/business-risk-identification-product-specific-terms?lang=zh)
- **有源 H5。** 火山文档列出的服务端操作为 CertH5ConfigInit、CertH5Token 和 CertVerifyQuery，版本 2022-08-31，签名服务 cv，主机 visual.volcengineapi.com。按有源模式配置。需在跳转前将本次核验绑定到当前账号、本人档案、业务单和短期会话。优先确认由厂商 H5 收集姓名、证件号且服务端能可靠将回执绑定到我方原会话的方式。如果该方式没有可验证的绑定字段，选用服务器预取 bytedToken 的模式，取得必要授权后仅短时处理中间资料。不得接受客户端自行提交的外部核验 Token 或回跳状态作为实名证据。 [H5 配置](https://docs.volcengine.com/docs/large-model-of-image-generation/h5-plan-configuration-1?lang=zh) · [H5 Token](https://docs.volcengine.com/docs/large-model-of-image-generation/h5-token-configuration?lang=zh) · [H5 结果查询](https://docs.volcengine.com/docs/large-model-of-image-generation/h5-authentication-result-query?lang=zh)
- **身份及年龄门禁。** 现代艺人入口在 src/http/artist-routes.js，现行 IdentityProvider 需要可按原请求恢复的可信绑定。默认供应商未选定。现有接口先核本人、记录原请求，再接收服务端结果，按匹配的账号与档案、签发方、主体指纹、有效期、年龄段、活体及手机号核验要求落库。H5 启动、取消和查单不能直接套成一次同步实名成功。普通二要素一致、单独活体通过或短信登录各有自己的证明范围，均不可合成为未经验证的艺人资格。年龄只取经核验绑定的可信出生信息或供应商年龄证据，由后端按现行规则处理。年龄未知时保留未知。测试成人、14–17 岁及不满 14 岁边界时先用供应商沙箱或合成回执。
- **H5 平台评估。** 首选顶层 HTTPS 页面。Flutter Android 以系统浏览器、合规 HTTPS 回跳或原单查回作为优先验证路径。Flutter Web 用支持的顶层浏览器页面，并验证摄像头准许、拒绝、关闭、重进和回跳。厂商说明 Android 依赖浏览器内核和版本，WebRTC 等能力不足可按其设置降级录制。厂商不建议使用 iframe。满足 Android 及 Web 真实设备验收后再确定最终方案，原生 SDK 作为 H5 确认无法覆盖时的备选。 [H5 接入与兼容性](https://docs.volcengine.com/docs/large-model-of-image-generation/h5-access-document?lang=zh) · [厂商常见问题](https://docs.volcengine.com/docs/large-model-of-image-generation/frequently-asked-questions-and-support?lang=en)
- **服务端回执。** 回跳只用于提示和触发查询。按同一会话及业务请求取回厂商结果，核技术状态及业务通过、活体和权威源比对，再结合原门禁。默认查询加 omit_data=true，默认不取 RTC、OCR 和证件详情。在需要可信年龄信息时先确认厂商能否提供最小字段，再调整。厂商说明查询结果有效期一小时，异步存储可能短时未就绪。对超时、用户取消、过期、漏回跳、错绑或重复请求分别记录，仍可查的原单先查回。证件原文、人脸照片、视频、核验链接及临时凭据不写业务日志、证据附件、分析系统或共享仓库。处理敏感个人信息的告知、单独同意和保存期限须经项目合规确认。 [结果查询说明](https://docs.volcengine.com/docs/large-model-of-image-generation/h5-authentication-result-query?lang=zh) · [个人信息保护法](https://www.miit.gov.cn/zwgk/zcwj/flfg/art/2022/art_04a0f1fb5df244e39688fd5372623a8d.html)

## 本机检查

后端实名准入、关联身份和使用策略定向检查 69 项通过，0 失败、0 跳过。测试进程禁止外网调用，使用隔离库及模拟提供方。本机 Edge 158 在回环安全上下文具备 MediaDevices、WebRTC、MediaRecorder 和 WebSocket 接口。检查未申请相机权限，ADB 列表无设备。Android 系统浏览器、部署后的 Flutter Web 和厂商 H5 的实际采集、回跳及查单仍待获准后的端到端验证。

## IAM 和 STS 判定

- CVFullAccess 是甲方说明 app-server 已有的权限。公开 H5 文档确认签名服务为 cv，但该权限名称无法证明相关产品条件、角色信任或目标操作已经生效。先用现有授权材料核对具体操作以及项目范围，完成后再确认缺项。
- BusinessSecurityServiceOpenAPIAccess 在内容审核交接中仍为待确认。要核对控制台是否已绑定、二要素 Action 是否包含在其现行策略里，以及是否覆盖 APPID 1094477。内容审核已有接口和额度继续按原方案，二要素和有源各自记录授权、预算、会话和停止条件。
- H5 官方接入文档将短效 STS 三件套列为 H5 入口必填。部分服务端 OpenAPI 签名头中的安全令牌一般可选，不代表 H5 无需 STS。先核现有角色 TRN、对 app-server 的信任、AssumeRole 权限、角色策略允许的操作和最短有效期。厂商示例列出 STSAssumeRoleAccess 与 CVFullAccess。若当前已有更窄的角色或策略，优先复用。前端只收到该次 H5 所需的短效权限，app-server 长期密钥留在后端。TOS 自定义产物留存为可选，不作为本批前置。 [H5 临时凭据说明](https://docs.volcengine.com/docs/large-model-of-image-generation/h5-access-document?lang=zh) · [STS 授权配置](https://docs.volcengine.com/docs/Largemodelofimagegeneration/ObtainTemporaryKeySTS?lang=zh)

## 集中交接清单与试用窗口

| 缺项 | 一次性提供或确认的内容 |
| --- | --- |
| 应用和接口 | 1094477 的二要素控制台 API 说明或脱敏请求响应，含实际业务场景、成功／不一致／未知、SDK 版本及查原单能力。确认已购有源产品可用的 H5 模式、测试 H5 配置或生成资格、测试 HTTPS 回跳地址，以及原会话绑定字段。 |
| IAM 及本地凭据 | app-server 现有策略明细及作用范围，确认该用户的受控 AK/SK 文件位置，不提供密钥值到聊天。H5 补已有角色 TRN 和信任/动作权限，不先扩权。 |
| 平台与测试数据 | 能访问 HTTPS 回跳的隔离 Web 测试入口、受控 Android 设备及浏览器。优先使用厂商认可的测试身份资料和模拟回执。必须实际跑活体时，单独确认已知情同意的成年测试人员、材料处理方式及清理责任人。 |
| 额度、计费和授权 | 二要素 500 次包的实际剩余量及精确到期，有源与静默试用的次数及精确到期。分别核对配置、Token、取消、重复、失败、查单的扣量，确认后付费拦截能力，再批准两类真实试测的次数和预算。|

待批准的首轮建议二要素最多 6 次、有源最多 3 次，静默活体先设 0 次。失败和异常组合优先走合成验证。数量是建议上限，和已拥有额度分别记录。本轮预计仅使用核实可抵扣的额度，额外付费预算暂为 0。可将实名试用窗口与内容审核对齐到北京时间 2026-12-19 00:00 之前，执行时再取授权及实际套餐更早的截止时刻。各服务独立按已核清的最坏扣量留足余量，到期、耗尽或状态无法核对时停止对外提交与查询。1 QPS 不等于免费次数。若后付费无法隔离并且最坏扣量无法证明由剩余额度覆盖，维持关闭。内容审核原 11 次和七维额度口径继续单独执行。
