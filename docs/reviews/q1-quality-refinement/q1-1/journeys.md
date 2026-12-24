# 正向走查与反例　2026-12-24

范围为真实 Flutter Web 发布构建（390×844）、Vue 构建（1366×850）、Node HTTP 及隔离 MySQL。浏览器用 Edge 和 Playwright 的语义元素，账号走合成短信与显式选身份，只请求本机回环端口。服务商均未出网。授权与支付使用合成证据。下表区分浏览器和接口，同一行的独立用例不能连成一笔订单。

[页面与 HTTP 索引](browser.json) 保留每次截图前自上次截图以来的请求路径及状态码，含中间导航，跨脚本没有统一时间线。截图里的名称、业务编号、时间和金额属于合成业务。只保存筛选后的页面，登录码、令牌和原始请求体未归档。[套件结果](tests.json) 按执行批次保留通过项和日志摘要。

|业务、角色|浏览器实际到达|隔离接口、事务及权限复核|结论与限制|
|---|---|---|---|
|艺人本人、机构负责人及员工|[本人档案](screens/Fnorm.png) → 我的数字形象 → 建立档案 → [确认](screens/Fcreate.png) → 返回后再读。数字人由 0 增至 [1](screens/Fread.png)，页面标为尚未交付，语义树内为 Q1-Synthetic|artists、artists-staff-access、artists-contract 覆盖实名归属、免费形象与声音归档、独审服务、本人撤权及员工权限交集。Q1-01 另验晚到响应、部分故障与 403|档案建立不推导长期模型或付款。确认框名称层级记 Q1-18。受托人跨身份检查采用组件和服务端用例|
|权利人、被许可人、审核员|从[已有私人许可](screens/Flic.png)到[原预留和合同](screens/FlicDetail.png)，总价 250 元、生效前 100 元，许可费与整片制作费用分列|supply 完成作品登记、权利人及作者区分、独审、撤回保留原版。本人肖像与声音同意分开建、查和按范围匹配，非本人不能代同意。artists 复核声音不能借用脸部同意，撤回立即阻断旧版本读取和传输。licensing 覆盖证据独审、授权发放、项目用途、并发额度、退款后停止新增改编|个人同意撤回、作品撤下和合同许可终止各按原规则判断。未实施随意撤销已生效的合同许可|
|通告双方、独审及局外人|通过当前 [通告](screens/Qtab2.png) 和 [消息](screens/Qtab3.png) 栏进入，对无公开通告的页面只记录入口|v3-notice 新建投稿、独审、双方意愿成立，读取同一工单，无平台订单。双方读同一会话，局外人拒绝，买方发一条、供方读到一条。追加同案撤回见下。notices 复核撤回后禁止转换，v3-audition 另验试镜互认|同案业务为 HTTP 级，无真人会话、签约或自动授权|
|定制客户、受理员、平台签约机构、制作人和财务|客户输入及重开草稿。运营从受理中打开成长纪念，读取[两版提交](screens/Vhistory.png)。只有个人身份时[禁止平台报价](screens/Vquote.png)。同账号切换签约机构负责人后[买方与原版本带入](screens/Vorgquote.png)，[规则编号仍空](screens/Vrule.png)|customization、customization-trade、customization-delivery 覆盖同一新故事人工报价及 30/40/30 分期到交付、无权操作、停工退款及版权门禁。participation、fixed-income-release 另案核实外部角色合同、多方版本、里程碑、独立财务核验、成片与发行证据，未给平台虚增实收|确认 Q1-10 的受理报价入口。页面未填虚构规则或提交报价。外部付款和自营分期分案验证，未声称五卡同单完成两种合同|
|自营买家、退款复核员|登录回[订单](screens/Forders.png) → [待付详情](screens/Fdetail.png)，显示 600 元及原单约束。独立复核人另读 [99 元退款](screens/Vrdetail.png)|v3-commerce 先拒绝未获准销售，再用合成准入验证购买、仅买方下载、核实退款后失权。消费余额案例另核未知、部分退款与重放。定制取消另验审批与实际到账分离|普通订单与退款页面分案。未进行真实支付宝收单，未用营销样片代售|
|消费者、星探及历史账户|[星探中心](screens/Fscout.png) 引导开户，选阅读规则后[未配置有效规则，未开户](screens/FwalletOpen.png)|v3-commerce 在有规则的独立库验证 299 元未解锁，再充 1 元激活，余额 300 元、消费成长 0。并发消费占用 99 元，完成后余额 201 元，资格不因消费重复增加，渠道净收款 0。wallet-cross-period、source-separation、refund-entitlement-journey 验 365 天、续期、冻结、历史本金和积分冲回|页面未伪造已开通账户。资格正向证据在 HTTP 及账本层，真实储值入口保持关闭|

### 同案撤回的复核方式

沿 `test/v3-notice.integration.test.cjs` 的临时副本，在双方读取消息后，供方对投稿 `POST /notices/records/{submission}/close`，按原版本与同一幂等键再次提交，比较两次返回 ID。买方读取 `/notices/records/{case}` 得到 CLOSED。沿原 `/gigs/orders/{case}/conversation/messages` 另发消息实际为 409。该附加断言仅在本机隔离进程运行，未替换仓库用例，单列 1 项。

## 五卡发布与补件

从既有 80 字段材料取五份模板，由具备发布权限的合成账号调用现有 stories.publishTemplate。买家通过实际 HTTP 建立草稿并回读原版本。婚礼卡另发 v2 合成说明，保留 v1 草稿，核对原说明及字段后继续提交。其余分类保持 v1。没有直改状态、建立第二套表单或发布到线上。

|品类|字段数|附件序位，从 1 起|必填键|页面|
|---|---:|---|---|---|
|婚礼与爱情故事|16|14、15|moments|[Flutter](screens/Fwedding.png) · [Vue](screens/Vcard0.png)|
|祝寿与长辈人生回顾|18|16、17|moment|[Flutter](screens/Fcard1.png) · [Vue](screens/Vcard1.png)|
|创始人与创业历程|20|18、19|turn|[Flutter](screens/Fcard2.png) · [Vue](screens/Vcard2.png)|
|同学会与战友重聚|15|12、13、14|memory|[Flutter](screens/Fcard3.png) · [Vue](screens/Vcard3.png)|
|成长纪念与成年礼|11|9、10|milestone|[Flutter](screens/Fgrowth.png) · [Vue](screens/Vcard4.png)|

- 两端各自登录后读取分类接口，逐类选择。比较五类代码、标题、模板版本和 80 个字段的键、类型、顺序、必填标志。归一后摘要一致，详见 [cards.json](cards.json)。表中 11 个附件位验证到结构和顺序，未逐个上传文件，也未填写全部可选题。
- 每类均经 DRAFT → SUBMITTED → INTAKE → SUPPLEMENT_OPEN → SUPPLEMENT_DRAFT → SUBMITTED → INTAKE。指定必填项发补件，保存回答和补件说明，复提后旧受理时间清空，原岗位再受理。库内逐类确认提交次数为 2 且状态 INTAKE。首次及补件提交采用受控 HTTP，页面另验版本历史。
- Flutter 另选婚礼新版，输入合成文本，实际保存后返回草稿列表、重开并[读到原来的 18 个字符](screens/Fwedread.png)。六个选项中还包含一项原隔离模板。多品类选择到首题的距离记 Q1-19。三类样片与生产发布仍等待甲方确认。
