# S5 火山受控接续 · 2026-12-23

基线 PR51 `bbe23c26d9fb3c14f7935b97f677629ad526988a`。仅变更三个服务端适配入口。HTTP、迁移、客户端、支付和正式验收不变。未部署此候选。

## 启用条件

仅限已授权验证人员。原审核及普通实名试测截止时间仍为北京时间 12 月 19 日 00:00，原活体试测仍限测试环境及原批准期。旧审核批次累计量、授权和试用余额均不结转。

- NODE_ENV=production、PM04_VOLC_CONTROLLED=true、HOST=127.0.0.1、PORT=3106、专库 jx_volc_validation。禁用调试，保持 MySQL TLS 身份校验。禁止配置支付、模拟器或无关服务凭据。只通过本机或受控隧道访问。
- 新路径按实际环境、能力、当前配置摘要和当前版本回执核验 PRODUCTION_VERIFIED。CONFIGURED、APPROVED_TRIAL、SANDBOX_VERIFIED 均不能启用。缺少首份证据时先保持关闭，待获准后在独立环境用同配置适配器取证，复核回执并通过可信登记流程入账，再由业务入口验证。不得直接写库造状态。
- 身份用 providers/volc-controlled.js 的 identityConfig 计算配置版本。PM04_VOLC_SERVER_UUID 须与实际数据库实例一致。PM04_ORDINARY_IDENTITY_PRODUCTION_ 或 PM04_NATIVE_IDENTITY_PRODUCTION_ 分别加 ENABLED、APPROVAL_ID、ACCOUNT_IDS、ENDS_AT、MAX_ATTEMPTS。新 prod- 批号、获准账号 UUID、带时区截止时间、次数上限分别最多 6 和 3，按实际授权取更低值。不得混用旧开关和批号。活体的 PM04_NATIVE_IDENTITY_ROLE 只接受 jingjing-identity 角色，仍须核实所属账号，端服各自按动作限制 STS。
- 身份配置版本绑定凭据、批次、人员、角色、期限、限额、同意版本及实例。受控核验只允许本人知情同意本次试测的成年人员。沿用试测同意版本。二要素只写本人核验结果，活体仍需本人、近期登录及服务端证明。正式运营同意文本和留存规则另审。
- 审核使用 MEDIA_MODERATION_PROVIDER=volcengine-content-risk、VOLC_CONTENT_PRODUCTION_ENABLED=true、VOLC_CONTENT_CONTRACT_FILE 及独立的 VOLC_CONTENT_PRODUCTION_APPROVAL_FILE。禁止混入旧批准文件及试测开关。沿用原七项配额、样本摘要、实例和库校验，另要求 environment=PRODUCTION、status=AUTHORIZED、prod- 批号、显式限额及 once_per_sample=true。批准到期与七项套餐最早到期前一天取早。每批独立记账，不改旧账。私有 TOS 单独完成 PRODUCTION 准入。媒体任务另需匹配审核策略、媒体工具和独立 worker，保留人工复核。
- 停用时撤销相应登记并停止受控服务及任务，保留尝试计数及未知结果。已发临时令牌、签名链接按各自有效期处理。不得输出含凭据的配置对象、个人资料或原始响应。

## 定向证据

Node 22.19.0。按仓库配置回环 MySQL 及 JX_MYSQL_TEST_ENV_FILE、JX_TEST_FFMPEG、JX_TEST_FFPROBE，使用合成身份及隔离传输。在 backend_server 执行

```
node --test --test-concurrency=1 test/volc-controlled.test.cjs test/artist-native-identity.integration.test.cjs test/ordinary-identity.integration.test.cjs test/volc-content-moderation.integration.test.cjs
```

9 通过、0 失败、0 跳过。原 6 项覆盖 SDK 权限、本人会话、普通实名幂等、回执、文件边界及四类七项额度。新增 3 项用测试替身验证受控配置、撤销、凭据变化、跨库拒绝、试测与正式批次分离及样本范围。尚未验证生产业务调用和正式回写，未运行远端 CI。
