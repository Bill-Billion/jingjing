# PM04 第三阶段 · P3-1 集中契约交接

共同产品树 PR44 6ef624c48341f0db70ff200e9dfed3a4686ae366，需求归档 534222fc。服务端历史 091beafe、API 0.31.82-rc.1、MySQL 0225 兼容。新增契约 **0.31.83-rc.1**，新增接口按 [OpenAPI](../../contracts/openapi.yaml) 的 operationId 实现，当前登记为 NOT_IMPLEMENTED。合成 [JSON 样例](../../contracts/examples/pm04-phase3.json) 仅供独立开发。

| 域 | 新增 operationId 与已有复用 | 前端接入与约束 |
| --- | --- | --- |
| 资产和机构 | P3GetFoundation/P3SaveFoundation 复用既有本人、AVATAR、LOOK、VOICE、同用途及授权。P3ListCards/P3SubmitCard、P3GetCardForReview/P3DecideCard 为合格模卡的独立审验。 | 基础 READY 依有效真实脸声版本。组织材料操作按现有代理权；审验采取账户级独审，不能代本人授权。导入与生成两条路径。空为 data null，列表为空为 items []。 |
| 定妆照 | P3RequestPortraits/P3GetPortraits、P3GetPortraitsForReview/P3DecidePortrait。复用原主体、私有文件及相关权利。不占用收费订单。 | 三位置固定。仅运营可决定追加，未知不能追加。候选通常只供独审查看，App 只在整组交付且仍有权时显示结果 ID。首次等待服务时没有计费尝试。APPROVE 仅在真实内容审核通过后可用，RETURN 对应单位置退回，REGENERATE 只允许已知失败或退回且仍有余量。 |
| 制作 | P3AssigneeOptions/P3GetHandover/P3SaveHandover/P3HandoverEvent/P3DownloadMaterial。复用原项目、角色、确认、派单、版本、进度和现有订单。 | DIRECT 与 OPERATOR_ASSISTED 不建新项目。真实领取和收讫不同；代办动作记录实际操作人及外部团队说明，不能代替授权、验收或支付。材料读取支持 Range，权限按每项实时核。 |
| 受控传输 | P3StartTransfer/P3GetTransfer/P3PreparePart/P3CompleteTransfer/P3CancelTransfer。沿已有素材或项目文件对象注册接续。 | 启动调用同键恢复。服务器给 PUT URL、必须发送的头及有效期。只把文件段发送到这些 HTTPS 地址，不附账号或业务头。GET 回已收到分片编号/大小，外部不可用按状态显示，服务端校验完整摘要才给 file 引用。file.moderation=PENDING 表示实际审核仍待完成。 |
| 待办和现有路径 | P3ReviewQueue 返回独审核定日期任务入口所需的对象名、用途、原 id 和状态；普通角色沿原 accounts、production projects/records、messages/notifications。 | 待办按角色读取，不能将 API 列表的缓存当继续办理权限。优先沿用原消息、通知、项目明细和版本状态。新无关工作流不引入。 |
| G2 和服务 | 定位沿用原 GET/POST audition distance-location 路径，现行监护提醒原 API 保留。P3ServiceStates 为新增配置/审批/验证状态。 | 服务端有配置和已审可试不同；正式采购及真实联测等待对应节点。UI 的测试替身仅用于独立构建。 |

使用原 Bearer、X-Acting-Party、Idempotency-Key。账户级独审与队列不带 X-Acting-Party。带 If-Match 的命令检查 412 及 428。foundation 和 handover 创建允许 If-Match: "0"，修改按当前版本。原请求超时先 GET 当事对象或以**相同输入、键、原版本**重放，再核回包后决定新动作。一般 409 说明状态或命令条件不成立，禁止客户端自动换键。失权回 403/404，缓存弃用，旧链接不延长。UI 识别开放动作后仍以服务端为准。

有效分片尺寸为 8 MiB，最后一片为剩余大小。服务端检查厂商实际返回、完全分片顺序、长度、SHA-256 和媒体范围。取消、过期和撤权不能将文件挂到正式对象。待数据实施时，旧迁移/资产/交易记录不重写；新表加法演进，可回退代码而保留未消费的新增记录。具体迁移编号在后端提交登记。

前端在独立候选核入 PR41 00d800d4 的图标与导航外壳，并保留 PR44 V5.2。当前没有真实供应商调用、收费、正式发布或合并。
