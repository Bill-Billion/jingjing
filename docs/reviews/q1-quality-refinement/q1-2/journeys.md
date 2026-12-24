# Q1-2 · App 五条旅程走查

[回到交付报告](../Q1-2.md) · [截图、路由与 HTTP 状态](browser.json) · [故事数据库核对](stories.json) · [测试范围](tests.json)

## 取证方式

Windows 本机 Edge 无头浏览器运行 Flutter Web release。沿用 PR15 隔离 MySQL 服务、合成短信和买方登录，接受协议、选择个人身份。用可访问性按钮、选项、键盘输入、文件选择器、滚动和返回操作。为减少与本项无关的前置步骤，部分入口从已有记录深链直接打开。没有操作真实业务数据。

浏览器主环境含五种故事与项目原合成模板，由原仓库方法经测试商家发布。公开目录、通告、试镜和现货使用现有种子，映射到可在本机模拟短信登录的合成主体。准备数据的动作与端侧按钮操作分开记录。各组合成案例相互独立，不能把不同主体、不同订单的截图串成同一笔端到端交易。

页面索引按本地构建时间分组。早期画面用于说明复现及未再改动的路径。最终版本重跑原浏览器展示检查、五种品类定位、首次加载失败恢复、退出保留、丢回执恢复和历史故事读取等。截图保留合成业务号，索引归一化路径，不附登录凭据、请求头、验证码、账户运行文件或完整响应。没有页面脚本异常不代表每次媒体读取成功。

## A　发现与个人中心

- 从[广场](screens/square.png)进入搜索，输入 synthetic，打开[有结果的列表](screens/Aresult.png)和[艺人详情](screens/AresultD.png)，操作[收藏](screens/Astar.png)，进入[收藏和浏览记录](screens/Afavs.png)，[返回原详情](screens/Aback.png)。另从影片入口打开[视频商品](screens/Awork.png)，点击[作品收藏](screens/Astarw.png)，[返回广场](screens/Asquareback.png)，进入[我的](screens/Amine.png)。
- **边界**　公开资料不是邀约或许可。可见商品价格时仍可能只供展示，不能据此确认可以购买。另有[试镜方案及可选时段](screens/Cdates.png)，此处的试镜资格不由艺人公开页推断。没有覆盖全部禁约原因。
- **保留的失败**　现货种子用占位字节，隔离服务的媒体读取返回 503，页面保留重读和展示限制。未验证可播放预览，不能推断正式存储故障。未开户用户的钱包读取 404 与未开户页一致。
- 320×660 [搜索上半页](screens/Fsearch320.png)与[结果区](screens/Fsearchmore.png)。关键词按公开资料查找，关闭个性化后仍可筛选。短结果页首尾仍可读到相近的授权边界说明，长列表有独立提示价值，后续合并文案时保留两处的业务含义。

## B　本人、数字人及授权

- 从[本人档案](screens/profile.png)打开免费建档，输入 [Q12-First](screens/Bfirst.png)，返回修改为 [Q12-Actor](screens/Brename.png)，确认一次后在[本人档案](screens/Breturn.png)读回。控件测试另验证取消不写入、请求中重复确认只发一次、明确失败保留输入。
- 进入[本人同意](screens/Bscope.png)，核对[脸部、声音、用途和期限](screens/Bscope3.png)，用文件选择器上传[合成文字证据](screens/Bproof.png)。由测试库仓库方法为同一数字人用该附件准备仅私人档案的脸部和声音同意记录，再以本人打开[待独立审核详情](screens/Bpending.png)。未从界面完成签署，不把提交计为批准。
- [定妆照](screens/Bphoto.png)能区分免费档案、授权和生成前置，未选齐材料与同意时不可申请。另查[声音版本空态](screens/Bvoice.png)、[创建及托管记录](screens/Bmanage.png)和[公开作品](screens/Aartist.png)。没有触发模型、上传人像或采集声音。
- 另一位合成艺人的旧同意证据来自通用供给素材夹具。记录可读，艺人专属资产接口返回 404，页面[清空私有内容](screens/Bright.png)。该接口要求 artist_asset_links 关联。新上传的艺人私有证据可以读回。保留这项夹具兼容性限制，未将其认定为所有合法历史证据都能打开，未放宽读取权限。

## C　试镜与通告

[试镜预约](screens/Coffer.png)选择合成场次后显示[可约时间及本地时区](screens/Cdates.png)，先安全核查、待艺人确认、按合同直接办理费用。未创建新的完整试镜预约。通告支线实际完成双方互动，步骤如下。

1. 从[已发布通告](screens/Cnotice.png)和已送达合成投稿出发，接收人进入记录，查看[回复项](screens/Coptions.png)并[确认感兴趣](screens/Cconfirm.png)。
2. 原投稿显示[等待客服](screens/Cmutual.png)，同一[工单](screens/Ccase.png)已经开放会话。接收人发送[业务文字](screens/Csent.png)，投稿人从[修后提示](screens/Cnew2.png)进入原工单并[读回同一条消息](screens/Cread.png)。没有另建交易。
3. 投稿人填写原因并[确认撤回](screens/Cwithdraw.png)，[本人已撤回](screens/Cend.png)，[另一方重新读取](screens/Cendpub.png)后[原工单已结束](screens/Cclosed.png)，没有继续会话入口。没有推断所有旧链接和身份都通过失权验证。

## D　故事、共创、合同与交付

- [选择品类](screens/Dpick.png)后从首题开始。[婚礼](screens/Dcategory0.png) · [祝寿](screens/Dcategory1.png) · [创业](screens/Dcategory2.png) · [重聚](screens/Dcategory3.png) · [成长](screens/Dcategory4.png)。五种模板合计 80 字段，沿用历史覆盖成果。本轮五种都实际点开，不声称浏览器逐一录入 80 个字段。
- [缺少必填答案](screens/Dcheck.png)会定位错误。360 宽截断首次读取，区分[加载](screens/Dloading.png)、[读取失败](screens/DofflineFix.png)和[重读成功](screens/Drestored.png)。输入后[切换品类](screens/Dswitch.png)并[返回原表单](screens/Dkeepform.png)或[退出](screens/Dleave.png)均选择返回继续填写，[原答案保留](screens/Dkept.png)。
- 婚礼新版[保存草稿](screens/Dsaved.png)后[从列表重开](screens/Dreopen.png)。用不支持的扩展名触发[格式提示](screens/Dwrong.png)，再选合成 TXT，成功上传 25 字节。保存关联、重新打开，[文件名与选择框分行](screens/Dgap.png)，[受控附件记录可读](screens/Dgap2.png)。这里只验证文件选择、私有存储关联与状态反馈，不表示文字文件通过图片内容审查。
- [正式提交确认](screens/Dformal.png)后，浏览器让首次 POST 实际送达本地服务，收到 200 后只对页面丢弃回执。[输入及新提交冻结](screens/Dlost.png)，点击重试原操作，[恢复平台待查看](screens/Drecovered.png)。两次请求地址、幂等键、版本和请求体在内存中逐项比较相同。库中该需求仅 1 条正式提交并引用对应附件。[旧婚礼](screens/Dold.png)仍为模板 v1、已受理，[新婚礼](screens/Dnewpost.png)为 v2、待查看。页面当前版本 7 和 4 是请求对象版本。
- 成长故事由有权合成受理方通过仓库方法对原请求提出补件，用户从列表打开[缺项与原因](screens/Dsup.png)、[保存补充草稿](screens/Dsupsaved.png)、[重开](screens/Dsupresume.png)、[确认正式重提](screens/Dsuppost.png)，[平台待查看](screens/Dposted.png)。数据库版本 10、正式提交号 3，未把补件重提视作通过审核。
- 从[我的共创](screens/Eco.png)点发起，查看[原故事、承制方及规则前置](screens/Dcoform.png)，没有新建房间或模拟成团。查[报价列表](screens/Dquotes.png)和[对应故事及形成订单前置](screens/Dquote2.png)，另读[已保存尚未签署的合同快照](screens/Dcontract.png)。[订单未关联项目](screens/Dblock2.png)时可进入[项目空态](screens/Dproj.png)，未把平台收款等同开工。
- **另案正向**　利用 production.integration.test.cjs 的历史制作、升级与正式成片可读检查点，另起临时隔离库与 HTTP 服务。仅定向本地 API 端口，使用夹具买方和合成短信进入同一 Flutter 构建。从[项目列表](screens/DHproject.png)点查看项目，读[四阶段版本](screens/DHstage3.png)，从[我的交付作品](screens/DHworks.png)点查看成片，读[验收、付款、下载条件](screens/DHfinal2.png)。状态来自夹具，未从页面再做制作、验收或下载。临时观察脚本不替代原集成套件。

## E　订单与权益

[订单列表](screens/Eorder.png)及多笔合成记录分别展示[付款前置](screens/Epayment.png)、[结果待核实](screens/Eunknown.png)、[已记账订单](screens/Epaid.png)、[渠道、预付与外部金额分列](screens/Esplit.png)、[合同与实收差别](screens/Esplit2.png)、[申请退款](screens/Erequest.png)、[测试退款回执](screens/Erefund.png)和[历史依据](screens/Elegacy.png)。外部已核验为 0，仅检查分列显示。未制造非零外付或真实到账。

[未开户页](screens/Eempty.png)没有伪造余额。另一位合成用户由独立的规则提交人和审核人经钱包仓库准备规则，通过隔离模拟提供方记入 300 元。App 读取时没有该收款主体的可用渠道，[其他主体 300 元、当前可消费 0 元](screens/Efund.png)分开展示。进入[星探中心](screens/Escout.png)、[晶钻中心](screens/Epoints2.png)、[充值记录](screens/Erecharges.png)，可见会员有效、成长及晶钻分别计数。另查[监护与退款说明](screens/Fguard390.png)。没有给未成年人开通资格，未办理真实充值或退款。

原 PR15 展示检查也保留了[订单](screens/pr15-app-orders-mobile.png)、[旧单列表](screens/pr15-app-legacy-list-mobile.png)与[旧单详情](screens/pr15-app-legacy-mobile.png)。没有把私有依据补记为渠道实收。

## 适用范围

实际使用现有深色主题与 360×800、390×844、430×884/900 等视口，另补 320 宽。Flutter 控件测试使用 360×720、1.5 倍字号及底部 260 的模拟键盘占位。浏览器使用键盘输入、滚轮和页面返回，不能代替原生输入法、系统返回手势、硬件与 iOS。无可用 ADB 真机。本次不包括 Vue 体验专项，原工作流网页检查继续运行。
