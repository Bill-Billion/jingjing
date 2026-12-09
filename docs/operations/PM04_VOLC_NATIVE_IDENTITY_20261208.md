# PM04 T2-C 火山有源活体核身试测

联合基线 `c825fcb8`。本批增加艺人本人有源核身隔离入口，契约 `0.31.85-rc.1`，迁移末版 `0235`，共 235 项。普通实名二要素维持独立办理。正式验收登记依旧为 19 通过、124 部分、8 未运行。

## 角色与实际回执

2026 年 12 月 8 日（北京时间）使用受控昆山主体凭据向火山实际执行 `AssumeRole`，确认返回主体为 `jingjing-identity`，有效期 900 秒。首次请求号 `20261208170549FC2CEDFA899C35B6AD48`。Android／iOS SDK 所用会话范围请求号 `20261208171848A6BB2F1C3FE432DD91A4`，后端所用会话范围请求号 `20261208171848F5BE08E207D0EA8D69AC`。这三条回执验证的是角色扮演和临时会话签发，角色的核身动作仍须挂载后实测。

将 [角色权限 JSON](PM04_VOLC_NATIVE_IDENTITY_ROLE_POLICY.json) 保存为火山 IAM 自定义策略，加到 `jingjing-identity` 角色。保留 `app-server` 现有、限定到该角色的 AssumeRole 策略。仅这六个动作使用 `Resource: ["*"]`，所核对的这些 CV OpenAPI 未提供可填写的单个核身资源 TRN。后端每次扮演角色时进一步限定用途。

| 使用方 | 临时会话动作 | 依据 |
| --- | --- | --- |
| 原生 SDK | `cv:CertInit`、`cv:CertSDKUpload`、`cv:CertAuth`、`cv:CertVerify` | Android 3.5.0 AAR 中本项目实际选择的服务端 Token 有源核身路径 |
| 后端 | `cv:CertToken`、`cv:CertVerifyQuery` | 火山 TokenPro 与 QueryPro 接口 |

服务器负责签发核身令牌并查询原会话。只有可信响应确认活体和人证比对均成功，才写入现有艺人本人身份记录。设备 SDK 回调只用于引导结果查询。客户端收到的是用于当前 SDK 操作的短期凭据。App 没有本方长期密钥；查询请求不索取人脸图、视频及证件数据。此次隔离试测认证期限随本次隔离窗口截止。App 中的原生试测入口由 `JX_NATIVE_IDENTITY_TRIAL=true` 控制，服务端限定于试测环境、获准账号、截止时间和尝试次数。

## 原生构建与本机试测

- Android AAR 3.5.0 在受控本地目录，SHA-256 为 `00faecfd7733aa2456353361b9b93a1a76704bba3d5879c394d063385a69bc47`。构建传 `-Ppm04NativeIdentitySdk=<AAR 绝对路径>`，Dart 定义使用 `JX_ACCOUNT_API_URL=http://127.0.0.1:54138` 及 `JX_NATIVE_IDENTITY_TRIAL=true`，目标 Android arm64，使用独立调试包名 `com.jingjingshangri.jingjingshangri_app.nativeidentity`。服务器和 ADB 均使用 54138。Android 测试需要支持前置相机的真机。
- iOS 原生桥接已加入。官方 3.5.1 下载归档 SHA-256 为 `b6094c7554deddb09d81a0668458982242ee6459e979677dc975db2ce9ee52e9`。Mac 侧按官方指南为 Runner 配置 `BytedFaceVerifySdk.framework` 及官方要求的依赖，并为隔离构建启用同一 Dart 试测开关。Windows 上未进行 Xcode 编译、签名或 iPhone 实测。
- 后端本机入口为 `node scripts/pm04-native-identity-local.cjs --check-local`。通过 `JX_MYSQL_TEST_ENV_FILE` 读取现有本机隔离 MySQL 配置，检查仅创建并清理专用隔离库和合成档案。之后仅在获准试测时使用 `--serve-approved`，绑定回环地址，最多 45 分钟、一次核身会话、一次 SDK 活体尝试。短期的登录资料和验证码只保留在本机受控目录，启动器会报告该目录，退出时清理并仅保留精简回执。
- USB 连接后使用 `adb reverse tcp:54138 tcp:54138`。参与者以合成手机号和本机捕获验证码正常登录，进入「我的艺人 → 艺人档案 → 本人有源活体核身」，本人阅读说明、单独同意并直接在手机内填写本人姓名和身份证号。试测只登记脱敏请求号和业务结果。隔离样本中的姓名、身份证号、人脸、短期凭据、供应商 SDK 二进制和个人填写页面截图均不入库。

## 本批验证

- 本机后端定向测试 27 通过，含真实隔离 MySQL 的会话、原键恢复、跨账号拒绝、服务端结果和普通实名回归。隔离启动器创建及清理试测库通过。契约 719 个操作、22,166 项检查通过。正式验收登记校验通过。
- Flutter 定向静态分析通过。Android 试测包实际构建，APK v2 签名验证通过，已逐项核对官方 AAR 的 9 个 arm64 库均进入安装包。产物 `jingjing-native-identity-android-arm64-debug.apk`，152,439,701 字节，SHA-256 `e3fffeab23bc2f662e8137cf85abb1638f3ae5aef4f08fba94f8258637d1d088`。官方 AAR 的部分遥测类出现 D8 栈映射警告，最终构建成功，运行表现留真机确认。
- 发布时未识别到 USB Android 真机，角色业务策略挂载未获确认。真实有源认证会话、相机采集、人证比对和业务通过回执仍待实测。

## 2026-12-09 Android 真机复测

- Xiaomi 13 首轮已完成会话签发及一次服务端查询，火山返回未通过，请求号 `20261209115828734140CB1CA93CFF6C9B`，艺人身份保持未核验。结果记录未提供拒绝原因。测试人员报告姓名框弹出英语安全键盘。
- 修复候选 `ec5912fd` 将姓名框声明为姓名输入，并停用输入法个性化学习。旧配置在当前 Flutter Android 引擎中将姓名框标为可见密码。身份证号仍遮盖显示。Flutter 定向静态分析和 Android 构建通过，独立测试包的 v2 签名通过，SHA-256 为 `7a32266e5b9afae7c9e9d7b17172ae9e870baf4d05f11c49e8c55007f2a45f54`。
- 修复包已在 Xiaomi 13 安装并实际输入中文。测试人员本人同意并完成相机流程。本轮仅创建一个会话，服务端查询一次，火山请求号 `202612091205512E4B7FE6BFC55180BCFD`。原会话、艺人身份记录及 App 结果一致为通过。试测使用本机隔离库和独立账户。

## 官方资料

- [增强版 SDK 下载](https://docs.volcengine.com/docs/large-model-of-image-generation/sdk-overview?lang=zh)
- [Android 接入](https://docs.volcengine.com/docs/large-model-of-image-generation/android-version?lang=zh) · [iOS 接入](https://docs.volcengine.com/docs/large-model-of-image-generation/i-o-sversion?lang=zh)
- [TokenPro](https://docs.volcengine.com/docs/large-model-of-image-generation/token-prointerface?lang=zh) · [QueryPro](https://docs.volcengine.com/docs/large-model-of-image-generation/query-prointerface?lang=zh)
