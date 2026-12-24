# Q1-3 岗位与同案证据

[报告](../Q1-3.md) · [按步骤检索 HTTP 与截图摘要](browser.json) · [数据库关联与另一库的隐私回执](cases.json)

Edge 无头浏览器运行真实 Flutter Web 与 Vue 产物。页面使用合成验证码登录，按页面选身份。服务端运行于本机回环，MySQL 随机隔离库。验证码、原始订单、支付提供方、身份材料及上传测试文件都是合成资料。用页面按钮、表单、文件选择及带本案参数的路由操作。部分深链直接打开，未声称每一步都从首页导航。浏览器索引按取证点记录响应，非请求总数。未保留会话、验证码、原始业务正文或隐私附件。以下短号只用来定位同一测试记录。

## 四组跨端操作

|分案|真实页面操作|准备和结果边界|
|---|---|---|
|故事 46810d06|App 新建婚礼故事并[正式提交](screens/Asent.png)。Vue 受理，提出[补件](screens/Asupp.png)。App 保存、[重开](screens/Dsupresume.png)、[重提](screens/Aresub.png)，Vue [再次受理](screens/Aaccept2.png)并[提交报价](screens/Aposted.png)|五类模板是隔离夹具。提交 13275ebc → 329fd085，补件 RESPONDED。需求 v7 INTAKE。报价 1c8a7b81 的需求、提交和摘要均指向第二版，60000 分，IN_REVIEW。未签约或付款|
|授权 2f95e605|成年本人建合成形象，上传 TXT，勾选脸部、声音、私人档案，填写 CN 和明确起止时间。[确认](screens/Bpre.png)后提交。另一人用获授权的 Vue 审核岗查看、读取本案凭证 200、[批准](screens/Bdone.png)。[本人回读](screens/Bread.png)|同一 CONSENT 从 SUBMITTED 至 v2 APPROVED。私人使用方为本人，未借审核权限查询其私人身份。审核页已有记录可见，公开机构名称查询 404，保留[待核验及编号](screens/ConsentFocus.png)。错配其他艺人记录返回 404|
|退款 6cac45f5|买方 App 从原付款提交 1 元申请。Vue 独审人[读取原付款](screens/Rdetail.png)、查退款列表、[批准](screens/Rapproved.png)。买方[回读](screens/Rseen.png)|夹具先建 d635d987 原单和 2264f9a9 成功模拟付款 180 元。已实退 0 元，申请占用后剩 179 元。v2 APPROVED，退款分录 0。未执行退款、未产生真实资金。申请人不能据批准提示认定退款到账|
|互认 0312b683 → 7cd98d28|[发布方 App 回应](screens/Cmutual.png)形成[工单](screens/Ccase.png)。参与方在 Vue 查看[工单](screens/Cseen.png)及[会话](screens/Cvuechat.png)，无关人[404](screens/Cdenied.png)。投稿方在 App [撤回](screens/Cend.png)。Vue 重读[已关闭工单](screens/Cafter.png)，旧会话读取[409](screens/Cafterchat.png)|前置投稿、一方意向及独审由合成接口准备，非双方从零录入。投稿 WITHDRAWN，工单 CLOSED。会话 fae77017 行仍为 OPEN，读取受工单状态约束。未据此认定会话物理关闭、撤回后所有写路径均已验证，亦无自动签约授权|

## 六类岗位

|岗位|有数据的办理与核对|证据边界|
|---|---|---|
|A 运营受理|Aqueue 待办、受理、版本查询和报价见故事同案。另以获准运营账号[推荐公开艺人](screens/FeatureSent.png)，换独立账号核对展示来源及有效期，[通过](screens/FeatureDone.png)，[目录回读](screens/FeaturedPublic.png)|仅发布至临时库。没有改动正式模板、样片或生产目录|
|B 机构负责人|[组织身份](screens/VArole.png)、[成员与受托档案](screens/MOwnerProfile.png)、委托关系列表、原单报价、[变更报价](screens/ChangePick.png)、VPorder 原约定。商单互认和会话用上一表独立案例|变更使用另一个有原合同、首款、开工及 CREATIVE_CHANGE 的隔离项目。选到本机构 r04.synthetic 版本 1，未另签、未改价。未验证所有机构代理商单组合|
|C 艺人服务|机构负责人、员工分别读同一真人。[受托员工可见](screens/MStaffProfile.png)，收回后旧地址 [403](screens/Mdenied.png)，[列表移除](screens/Mrevoked.png)。另查艺人本人[原服务申请](screens/serviceDetail.png) DELIVERED 和授权同案|逐人授权及撤权由 artists-staff-access 测试辅助代码准备和触发。本人端旧授权关联资产读取 404，归入 Q1-4 检查，未据此断定撤权页已闭环|
|D 制作|生产夹具已有指派和版本。制作方查看项目、约定、文件、历次反馈、版本及客户验收，独审人查看[审片页](screens/VPverind.png)。客户在 [App 查看用途及交付状态](screens/DPmore2.png)|项目入口和成片同库。另用同类新夹具定位[状态矛盾](screens/VPconflict.png)，未与第一项目拼接。未重走所有阶段上传、制作方补件写入或发布。故事补件不代替制作补件|
|E 独立审核|分别验证精选内容、[商品规格](screens/Espec.png)、授权原件、退款和隐私答复。对隐私材料先检查[未读门禁](screens/privacyBlocked.png)再[读原件](screens/privacyRead.png)并审核|按岗位分配合成权限。规格只读。独审不等同于提交人、执行人或客户验收|
|F 财务|原单、原付款、退款及[历史依据](screens/Flegacy.png)分开查看。独立读取外部凭证并[核实 41.99 元](screens/Fverified2.png)，平台账本收款仍为 0。历史约定的[余额](screens/Fbalance.png)、[对账表单](screens/Frec.png)及独审人另查|外部凭证与前述退款分案。历史财务夹具按原接口核对 MATCHED、退款及不同渠道环境隔离，页面未再导入账单。未发起真实对账或分账|

## 隐私与异常

- 第一库 PROFILE 副本请求 24c4daae。处理人从读取资料、生成合成副本至上传，[原界面](screens/privacyBefore.png)仍要另找候选。新界面在原案另传一份，立即看到[未勾选的新候选](screens/privacyAfter.png)，点击定位并[明确勾选](screens/privacySelected.png)后才登记答复。独审与处理人为不同账号。本人[取回获准附件](screens/privacyDelivered.png) HTTP 200，仍为 FOLLOW_UP。审批和领取不表示其他事项已完结。仅独审权限不足以读取办理记录，按现有要求为该隔离账号补齐读取所需办理权限，未改生产权限。
- 第二库另建两份 COPY。处理人已选附件后以同一标签页路由切换至[另一案](screens/newScope.png)，旧候选与已勾选项均未带入。没有模拟权限在异步请求飞行中途撤销。主体切换在定制报价页实测，隐私办理依账号权限，未将两者混作同一证据。
- 报价规则候选有权才可读取，主体切换后不继承选择。仅在浏览器拦截该 GET 分别注入 [503](screens/rules503.png)、[断连](screens/rulesoffline.png)和[空集合](screens/rulesNone.png)，恢复真实响应后可重新选择。前两项均未冒充正常空列表。退款页无权 [403](screens/Rblocked.png)，复核人员在本人付款路由 404，切换真实买方后[读取成功](screens/PayFocus.png)。未测试全站会话到期和操作系统剪贴板限制。
- 走查中用临时驱动从仓库的定制履约、人员权限、制作、V3 外部合同及历史结算测试中提取准备步骤，接入实际前端。仅在临时库内使用，未把这些派生驱动当作仓库整套测试结果。旧页面、失败探路和夹具准备不计通过。
