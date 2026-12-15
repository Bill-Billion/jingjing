# PM04 G2 · 待集中复核的产品体验

以工作树基线 **92322a1679f2f4d5d7c1b3b0b73fc450cf7c3db9** 的源码和既有报告为依据。本轮未重新截图，以下按给定角色和场景复核后再决定显示调整。

| 场景与角色 | 当前表现及影响 | 预期与证据 |
| --- | --- | --- |
| 许可标题。买家从 App /licensing 打开既有预留或许可 /licensing/record，Vue 用同一账号进 /licensing/reservations 或 /licensing/grants。从许可进入「确认将许可用于项目」，使用许可回包没有顶层 data.title、原预留有业务名的记录。 | App 从 data.title 取标题，缺失时显示许可类型加编号末四位。历史上不同剧本的凭证较难辨认。Vue 同案标题和实际历史缺失样例待 QA 复核。 | 当原快照有可展示的剧本名时优先显示原名，同处保留类型与状态。缺当时可授权显示的名称时，用稳定的原记录标识辨认。[小米真机证据](https://github.com/Bill-Billion/jingjing/blob/e6acd70b30f6e12ffe13c501ce7148f0daa1c922/docs/pm04/qa18/G18_XIAOMI13_PHYSICAL_DEVICE_20261201.md) · [App 标题取值](../../../晶晶日上工程交接包/01_源码/frontend_jingjingshangri_app/lib/licensing/license_models.dart#L263) |
| 变更报价。Vue 操作方从原定制订单进入变更报价。 | 项目、变更、订单、买方内部编号挤在主要区域，选结算规则仍需手填编号；选错规则可能提交失败。 | 优先展示服务名、原订单状态及相关金额；完整编号折叠保留。规则候选应按本单与报价条件过滤，不能只列所有生效规则。用户提供的红框反馈及上一轮本地预览是既有证据；修正不带入本批。 |
| 侵权处理结果。App 操作方打开 `/contract-six/infringement?id=案件编号` 的已处理原案。 | 历史冻结包显示 RESTORE、basis、处理人内部编号和机器格式时间；与已经中文化的时间线不一致。 | 用清楚的业务结论和时间，内部编号仍可核对。[真机报告与截图清单](https://github.com/Bill-Billion/jingjing/blob/e6acd70b30f6e12ffe13c501ce7148f0daa1c922/docs/testing/evidence/pm04-g18-xiaomi13-20261201/RESULT.json)。原截图 10 仍在测试机，上一轮本地补丁不带入本批。 |
| 财务展示。参演人或出品方打开 Vue 个人中心收入明细及 /finance/agreements/结算编号。App 从 /finance 到 /finance/agreement。使用已登记的合成发行分账，且有待付或调整。 | Vue 个人中心已明确展示留存、应计、已核验净支付与待付。仍需看同一收入在跨入口展示时，能否认出当前主体、币种、原来源及支付条件。 | 按同一原记录对账，能读清应计、调整、实际净支付和待付的当前条件。保留历史结算规则。[Vue 收入明细](../../../晶晶日上工程交接包/01_源码/frontend_ops_workspace/src/views/PersonalCenterView.vue#L34) · [S4-C E2E-12](../../pm04/qa18/S4_C_FINAL_EXPERIENCE_REVIEW_20261130.md) |
| 技术编号。Vue 独审打开肖像授权撤回后的 G02 详情或 /guardians/operations/监护编号。App 参与方在 /contract-six/guardians?id=监护编号 查看原案。 | G02 既有抽查发现详情两处完整 UUID。App 监护详情在状态后直接展示完整记录编号，密集时影响查找业务对象和待办。 | 优先展示业务对象、状态和下一步。完整原编号在详情可核对和复制。[G02 历史实拍](../../testing/evidence/pm04-s4c-experience-20261130/vue-g02-withdrawn.png) · [App 监护详情源码](../../../晶晶日上工程交接包/01_源码/frontend_jingjingshangri_app/lib/contract_six/contract_six_pages.dart) |

既有权益状态、争议时间线、已留存收入、Vue 争议进展、确认文案和登录回跳仍以 S4-C 原回执及其后基线为准。[S4-C 体验回执](../../pm04/qa18/S4_C_FINAL_EXPERIENCE_REVIEW_20261130.md)
