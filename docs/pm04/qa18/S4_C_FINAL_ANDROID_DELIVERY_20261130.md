# PM04 S4-C 最终体验修复与 Android 测试包交付

2026-11-30。最终联合源码为 **92322a1679f2f4d5d7c1b3b0b73fc450cf7c3db9**。从交付 b092c903、运行候选 4cc20157 接续。后端实际运行源码 a0854adb42f7af860cb9feb93d9b108937600eb8，契约 0.31.82-rc.1，225 项迁移，末项 0225。最终源码树、构建配置和证据 SHA-256 见下方结构化登记。

## 体验修复与复测

- 授权确认先显示本人、真人及数字人、接收机构、授权内容、具体用途、地区、起止时间和时区。未选择的声音或公开展示明确说明。展开后仍可核对原提交字段，提交参数和服务端校验沿用原规则。长内容可滚动，打开确认前收起键盘。Vue 审核记录短编号旁保留复制完整编号。
- 收银台的订单编号可复制。创建付款记录前显示原订单、付款阶段、金额、渠道及下一步。许可确认优先读许可名称及对象，涉及参演费用时先确认条款及付款影响。
- 已撤回的肖像链接，正常短信登录后回到原资料页，再按公开资料接口的实际拒绝原因显示授权已失效。初包 340f011d 在真实操作中曾落到「我的」，原失败保留。92322a16 只补齐已注册本地只读路由和定向断言，实际回跳复测通过。
- 继续核验上一轮的中文侵权时间线、权限提示和收入含义。原参演协议 7ae3dfd4 的出品方保留收入 ¥640 在 Android 和 Vue 均可读。Vue 在正式侵权原案 844ba894 显示「限制内容使用」「通知已送达」及业务日期。
- 集中修复使用 App 定向 61 项，肖像与登录导航修正另有 11 项。Vue 类型检查、构建及 14 项定向均通过。准确统一候选对本轮范围的实际结果见后表。上批原业务留用各自有效证据。Vue 财务审核详情仍可见部分英文账项目、角色代码及 ISO 时间。这里已验证的是出品方保留收入的准确业务含义，余下表达列入实体机与产品审查清单。

## 准确候选现场结果

- 授权确认及 320 dp、字体 1.30 的原生复测**通过**。核对默认授权事实、详情中完整字段及返回修改。现场未确认提交。 [consent-default.png](../../testing/evidence/pm04-s4c-final-delivery-20261130/consent-default.png)
- Android 现货付款确认预览**通过**。使用原未付款合成订单 816d5b83，预览后返回核对。 [payment.png](../../testing/evidence/pm04-s4c-final-delivery-20261130/payment.png)
- 肖像旧链接在 Android 正常短信登录后正确回跳并提示授权已失效**通过**。 [portrait.png](../../testing/evidence/pm04-s4c-final-delivery-20261130/portrait.png)
- 原参演出品方保留收入 ¥640 的 Android 显示**通过**。 [finance.png](../../testing/evidence/pm04-s4c-final-delivery-20261130/finance.png)
- 原侵权案 Android 同案中文时间线与时区**通过**。 [infringement.png](../../testing/evidence/pm04-s4c-final-delivery-20261130/infringement.png)
- Vue 与 Android 同协议同身份读到出品方保留收入 ¥640。 [vue-finance.png](../../testing/evidence/pm04-s4c-final-delivery-20261130/vue-finance.png)
- Vue 独审队列已实开原侵权案，时间线显示中文业务动作。 [vue-infringement.png](../../testing/evidence/pm04-s4c-final-delivery-20261130/vue-infringement.png)
- Vue 独审已实开原授权记录，短编号展示和复制完整编号一致。 [vue-review-consent.png](../../testing/evidence/pm04-s4c-final-delivery-20261130/vue-review-consent.png)
- 小屏授权内容可滚动，底部确认和返回按键可达。 [大字号上半屏](../../testing/evidence/pm04-s4c-final-delivery-20261130/consent-small-top.png) · [大字号下半屏](../../testing/evidence/pm04-s4c-final-delivery-20261130/consent-small-bottom.png)
- 许可确认的测试为 Flutter 组件及商用权利规则专项 18 项通过。保留的现场副本缺少合格许可与项目组合，实体安装包的绑定确认预览未做。
- 网关留证显示授权与付款预览无业务提交。 [预览请求统计](../../testing/evidence/pm04-s4c-final-delivery-20261130/PREVIEW_TRAFFIC.json)

## 远端 CI

| 检查 | 作业 | 结果 |
| --- | --- | --- |
| [服务器自动检查](https://github.com/Bill-Billion/jingjing/actions/runs/46381217115) | 无需数据库的接口格式与权限规则检查 | 通过 |
| [服务器自动检查](https://github.com/Bill-Billion/jingjing/actions/runs/46381217115) | 数据库、后台任务和服务器功能 | 通过 |
| [App 与网页账号页面检查](https://github.com/Bill-Billion/jingjing/actions/runs/46381222921) | 网页构建与真实接口浏览器检查 | 通过 |
| [App 与网页账号页面检查](https://github.com/Bill-Billion/jingjing/actions/runs/46381222921) | App 账号合同作品许可交易商单测试与网页构建 | 通过 |

CI 执行版本 `7e115dc92790ef3acc441aab6ce94740ac0e8efa`。其上三个文件为自动化用例，产品、构建和契约树与 APK 及 Vue 产物一致。

初次 CI 失败的浏览器断言要求默认显示完整 UUID。修正后的用例核查短编号并直接点击复制，与同次接口的完整返回值精确比对。 [准确 CI 记录](../../testing/evidence/pm04-s4c-final-delivery-20261130/CI.json) · [失败与修正](../../testing/evidence/pm04-s4c-final-delivery-20261130/CI_SELECTOR_REGRESSION.json)


## 安装和运行

本机 APK 位于 QA 工作树 .local/qa18/s4-c-final-delivery-20261130/refreeze/jingjing-pm04-build-92322a16-universal.apk，265843244 字节。SHA-256 为 **34f8e7da92148c12a50823bc4256226df47d6892f9ef1766cbef3e6c37952be9**。独立包名 com.jingjingshangri.jingjingshangri_app.pm03joint，Android Debug v2，签名证书 SHA-256 d93d4598353fe731261db0f7d37a63656f4141fc2ad483b54b449eeb3a081d93。版本 12.3.1（22），最低 API 24。包内包含 arm64-v8a、armeabi-v7a、x86_64。实际执行使用 Android 15 / API 35 / x86_64 模拟器，已核安装件与产物摘要完全一致。

Vue 最终产物在同一目录的 joint/vue，包含 92 文件，逐文件摘要见清单。最终补丁仅修改 App 登录路由及测试，Vue 源码树与已实测构建一致。

先按已有隔离环境手册从准确候选启动**合法、新的合成批次**及本机网关，受原时限管理。使用同一目录中的真实 MySQL、受控文件及模拟短信，无需改 Android 包内配置。APK 的正常入口仅使用回环 API http://127.0.0.1:54418。设备通过 ADB USB 反向转发接入同一电脑。下列命令中的变量均使用实际的本机路径和 adb devices 所列唯一序列号。证据表中使用过的角色包括合成艺人、买方、卖方和独立审核员，测试账号在对应隔离批次，验证码由本机 Mock 写入。已到期的测试状态和凭据继续保留原截止。

~~~powershell
Get-FileHash -Algorithm SHA256 -LiteralPath $apk
& $adb -s $serial reverse --no-rebind tcp:54418 tcp:54418
& $adb -s $serial install -r $apk
~~~

[隔离环境与正常入口操作](S4_B_ANDROID_WEB_SMOKE_20261128.md) · [APK 摘要](../../testing/evidence/pm04-s4c-final-delivery-20261130/APK.json) · [Android 安装回执](../../testing/evidence/pm04-s4c-final-delivery-20261130/INSTALLATION.json) · [Vue 产物摘要](../../testing/evidence/pm04-s4c-final-delivery-20261130/VUE_BUILD.json)

## 业务原生覆盖与交付边界

沿用前四批及定向收口证据。18 组里 17 组达到所列原生范围，G17 已完成所列闭环，G18 保持部分。12 条均已实际运行，12 条达到所列范围。试镜单 8756d20b 在自然时间成熟后以原库合法隔离副本完成清分。正式 151 项维持 19 通过、124 部分、8 未运行。

原试镜 T+1 结算同键恢复到唯一结算 `925c07e0-f23b-4318-acd3-18a094ae8c85`。平台应计 2,200 分，供给方应计 7,800 分，实付 0 分。已结算记录于北京时间 17:55:49.286 生成，原预约、原订单与原付款账本未变化。单次自动脚本原样保留失败。无关账号先命中监护门禁，返回 403 且未返回记录，脚本硬断言 404。随后只读核对同一隔离副本的唯一结算、三方确认与资金分录，共产生零次额外清分请求。 [单次原始回执](../../testing/evidence/pm04-s4c-final-delivery-20261130/ORIGINAL_TRIAL_SETTLEMENT.json) · [同副本只读核对](../../testing/evidence/pm04-s4c-final-delivery-20261130/ORIGINAL_TRIAL_READBACK.json)

[18 组及 12 条逐项原生范围](../../testing/evidence/pm04-s4c-final-delivery-20261130/RESULT.json) · [此前原生证据与三项体验修复](S4_C_FINAL_EXPERIENCE_REVIEW_20261130.md) · [本轮证据清单](../../testing/evidence/pm04-s4c-final-delivery-20261130/MANIFEST.json)

本地构建与页面验证实际用时 **23.86 分钟**。本轮网关、后端、ADB 转发和专用模拟器已停止。试镜按独立一次性计划执行。

## 实体手机检查和外部义务

| 负责人 | 条件与实际检查 |
| --- | --- |
| 设备测试及产品 | 获批后选择至少一台 arm64 Android 手机，经 USB 授权装包、冷启动、正常模拟短信登录。核对物理小屏、大字号、键盘、返回及弹窗滚动。复核授权事实、支付信息、许可提示、侵权与肖像、收入含义。 |
| 设备测试及运营 | 使用合成资料核相机和系统文件选择器、音乐或视频播放、系统下载保存、网络断开与恢复、应用后台切换、退出换号后的资料隔离。 |
| 业务及合规 | 七日曝光按原自然周期查看。隐私 COPY/ALL 原案继续 FOLLOW_UP，依法确认资料留存、原单处置和真实删除回执。 |
| 外部服务负责人 | 实名、短信、税务、支付、电子签、文件存储、模型、发行等真实服务在授权后逐项验证，保留各自真实回执及故障处置。 |
| 维护者与业务负责人 | 审阅原 151 项、实体手机记录及外部条件后办理签收。 |

只提交 QA 草稿 PR44。测试包为本机隔离 Android 包，正式发布仍需正常的正式发布权限、配置、签名和验收。
