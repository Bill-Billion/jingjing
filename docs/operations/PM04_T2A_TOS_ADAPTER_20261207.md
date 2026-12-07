# PM04 T2-A 火山 TOS 私有存储接入

从 PR46 冻结交付基线 820d5b7102852c320cd770f3d9b6fbeb63289b7f 建立独立存储候选。业务 API 为 0.31.83-rc.1，数据库为 229 项迁移，末版 0229。两端现有上传及文件接口继续使用。

## 存储桶与服务账号

项目方确认使用 jingjing-private，地域 cn-shanghai，IAM 用户 jingjing-tos，策略 JingjingTOSPrivateAccess。配置口径为私有、阻止公开访问、标准存储、SSE-TOS AES256，版本控制从未启用。保留此版本控制设置，TOS 的同名防覆盖在版本控制启用或暂停时失效。SDK 固定 @volcengine/tos-sdk 2.9.1。普通写入和分片初始化显式请求私有 ACL 与 AES256，普通写入和合并显式禁止同名覆盖。
[上海访问域名](https://docs.volcengine.com/docs/torch-object-storage/regions-and-endpoints?lang=zh) · [普通写入](https://docs.volcengine.com/docs/torch-object-storage/put-object?lang=en) · [分片初始化](https://docs.volcengine.com/docs/torch-object-storage/create-multi-part-upload?lang=zh) · [分片合并](https://docs.volcengine.com/docs/torch-object-storage/complete-multi-part-upload?lang=zh)

- 本机后端使用 tos-cn-shanghai.volces.com。仅在后端具备上海地域内网可达条件时，将 TOS_ENDPOINT 改为 tos-cn-shanghai.ivolces.com。浏览器和 App 直传始终签向 jingjing-private.tos-cn-shanghai.volces.com。HTTPS 保持证书校验。
- 核对应用 IAM 策略对业务对象前缀 private/* 的 PutObject、GetObject、DeleteObject、ListMultipartUploadParts、AbortMultipartUpload 权限。普通上传和分片初始化发送私有 ACL，真实测试时同时核对策略对这两个请求的授权结果。桶的公开访问、生命周期、跨域和策略配置由桶管理员管理。策略当前仅有项目方提供的名称，实际内容和权限尚未验收。
  [TOS IAM 权限与资源](https://docs.volcengine.com/docs/torch-object-storage/overview-5?lang=en)
- Windows 配置文件位于 %LOCALAPPDATA%\Jingjing\provider-config\pm04-t2a-tos.env。用文本编辑器直接填写 TOS_ACCESS_KEY_ID 和 TOS_ACCESS_KEY_SECRET，临时凭据另填 TOS_STS_TOKEN。它是后端的本地环境变量配置，与方舟、短信及 Green 凭据分别保管。启动受控后端时再通过 Node 的 --env-file 加载，保留原 MySQL 隔离配置，关闭 DEBUG、NODE_DEBUG 等可能记录签名或请求头的调试日志。
- PM04_PRIVATE_MULTIPART_APPROVED 保持 false。私有存储准入须有 volcengine-tos / private_assets / SANDBOX 的同配置验证记录。在批准真实测试并取得真实回执后绑定当前配置，完成分片准入再打开测试开关。之前的 OSS 验证记录不适用于 TOS。
- 切换不会搬迁旧对象或旧 UploadId。若有真实 OSS 文件、未合并分片或待办删除任务，正式切换前先核对存量、迁移与原任务归属。已有删除任务按原存储快照重新校验，不能直接指向新桶。
- 原 Green 媒体适配使用阿里 OSS 对象描述。T2-B 已转为 [火山内容风险识别适配及试用准备](PM04_T2B_VOLC_CONTENT_RISK_20261207.md)，单件私有取件待实测，沿用原审核门禁。

## 桶 CORS

在 TOS 控制台打开该桶的「权限管理 → 跨域访问设置」，逐条录入真实 Vue、Flutter Web 所使用的来源。来源应包含协议和端口，按浏览器请求的 Origin 原样填写。本轮同机 TOS 联测固定为 Vue 127.0.0.1:54846 和 Flutter Web 127.0.0.1:54847。启动时显式指定对应端口和 127.0.0.1，后端 API 来源白名单同步加入这两个 Origin。端口不可用时先检查占用，避免网页自动切到其他端口。原生 App 不受浏览器的 CORS 限制。

业务浏览器仅直传分片，桶放行 PUT 并处理相应 OPTIONS 预检。前端上传 Blob 时由浏览器提供 Content-Length，可发送 Content-Type。业务登录、授权、预览和下载仍由应用 API 控制，无需为这些操作开放桶级 CORS 方法。CORS 不提供桶访问授权。
[PutBucketCORS](https://docs.volcengine.com/docs/torch-object-storage/put-bucket-cors?lang=zh)

```json
{
  "CORSRules": [
    {
      "AllowedOrigins": [
        "http://127.0.0.1:54846",
        "http://127.0.0.1:54847"
      ],
      "AllowedMethods": [
        "PUT"
      ],
      "AllowedHeaders": [
        "Content-Type"
      ],
      "ExposeHeaders": [
        "ETag",
        "x-tos-request-id"
      ],
      "MaxAgeSeconds": 300,
      "ResponseVary": true
    }
  ]
}
```

## 清理未完成分片

在桶的「生命周期规则」页面新增一条适用于前缀 private/phase3/ 的启用规则，分片初始化后满 1 天清理未合并分片。应用续传期限为 4 小时，用户主动取消会按原逻辑请求中止。生命周期作为漏网分片的兜底，执行时间以 TOS 调度为准。保留既有规则，使用 API 写入时先读取再合并，避免整表覆盖。此规则只设未完成分片清理，保留已合并对象及正式交付。
[PutBucketLifecycle](https://docs.volcengine.com/docs/torch-object-storage/put-bucket-life-cycle?lang=en)

```json
{
  "Rules": [
    {
      "ID": "pm04-phase3-abort-incomplete",
      "Prefix": "private/phase3/",
      "Status": "Enabled",
      "AbortIncompleteMultipartUpload": {
        "DaysAfterInitiation": 1
      }
    }
  ]
}
```

## 本地证据与获批后的验证

- SDK 离线拦截测试覆盖普通和流式上传、分片初始化、读取已上传列表、合并、取消、Range、明确缺失和存储错误。预签名用官方 V4 固定向量验证，分片授权绑定方法、对象、UploadId、片号、长度及有效期，最长 120 秒。业务仍逐片核对服务端 PartNumber、Size 和 ETag，合并后回读原对象验证 SHA-256、字节数和文件类型。
  [V4 URL 签名](https://docs.volcengine.com/docs/torch-object-storage/url-contains-a-signature?lang=zh) · [UploadPart](https://docs.volcengine.com/docs/TorchObjectStorage/UploadPart?lang=en) · [ListParts](https://docs.volcengine.com/docs/TorchObjectStorage/ListParts?lang=en)
- 本机定向测试 75 项通过（SDK、文件访问、隔离 MySQL 业务和隐私），离线配置审计 11 项通过，均无失败或跳过。2026-12-07 已在 jingjing-private 控制台保存并回读本页的 CORS 及未完成分片生命周期规则，生命周期规则 pm04-phase3-abort-incomplete 已启用。控制台提示规则在创建后 24 小时内加载。首批小文件实测已按下述范围完成。生命周期自动执行仍待单独确认。

## 首批小文件真实回执（2026-12-07）

实测交付起点 9415f96c，运行源码 5c71bf0c。最终批次 t2a-live-20261207100740-2e262e42 的 8 组检查全部通过，36 个真实 HTTP 响应。隔离测试驱动使用真实 TOS SDK 和存储适配层，在两个实际 Chromium 浏览器来源上执行分片预检和上传。准入验证记录与身份撤权由测试驱动模拟，正式业务数据库和 App/Vue 页面未参与本次执行。

| 检查 | 真实结果 |
| --- | --- |
| 私有单件与加密 | 55 字节合成文件写入并读回，响应为 AES256。匿名读取 403，同名覆盖 409，原字节未变。 |
| 两个 Origin | 54846 与 54847 的 OPTIONS 均为 200，未允许的 54848 为 403。真实 Edge 在两个来源均完成预检和 PUT，且可读到 ETag 与 x-tos-request-id。 |
| 同一分片任务恢复 | 首会话传 8,388,608 字节，关闭后在第二会话读取原分片列表，再传 2,048 字节。合并结果 8,390,656 字节，SHA-256 为 c0d74568bdce8c3d3e092c69562fb40806c9a818b593559f4aa703cb43f45b8a，Range 返回 206。 |
| 长度、撤权与到期 | 错误长度返回 403 SignatureDoesNotMatch 且未产生分片。适配层撤权立即停止读取及新签发。已签 GET 在 TOS 侧到期后返回 403，扩展错误码 0002-00000032。本机时钟较 TOS 响应 Date 快约 10 秒，链接到期按 TOS 侧时间核验。 |
| 清理 | 两个合成对象均删除并读回 NoSuchKey。带 1,024 字节分片的废弃任务已中止，未合并分片查询及原 PUT 链接均返回 404，无遗留。 |

两次前置探测分别记录了本机 SDK HTTPS 代理错误，以及短签名按本机时间复查仍可读。对本次运行仅将该桶域名走直连，并用供应商响应时间复核签名失效。第一处对象后续确认未创建，第二处对象已删除。每次失败与清理分别保留。
[结构化回执](../testing/evidence/pm04-t2a-tos-live-small-20261207/RESULT.json) · [TOS 过期签名错误码](https://docs.volcengine.com/docs/torch-object-storage/doc-2-15?lang=zh)

费用上限 5 元。最终批次记录的对象下行 8,392,643 字节，包含整件回读、Range 和小件校验，账单还会按实际请求及存储量计费。若仅套用火山公开案例的 0.5 元/GB 计量，该批对象下行约 0.0042 元。账号账单金额尚未核实，公开案例仅作费用量级参考。
[计费组成](https://docs.volcengine.com/docs/torch-object-storage/Billingoverview-2?lang=zh) · [公开流量计费案例](https://docs.volcengine.com/docs/information-delivery-network/using-tos-as-cdn-pseudo-sourcetooptimizecostanddistributionperformanceback-to?lang=zh)

下一批按单独授权验证 500 MB 过程稿、2 GB 成片、业务端实际操作与正式准入。大文件前核对签名机时钟偏差及网络路由。自动生命周期按规则实际执行后单独核证。

## 第二批大文件真实联测（2026-12-07）

本批只验证两个大文件规格。实际浏览器及本机后端直连上海私有 TOS，未经过现有 ECS。两个样本为可由 FFprobe 读取的合成 H.264/AAC MP4，以 MP4 的 free box 填充到业务规定的准确字节数。此处验证传输和原件完整性。业务标识、内容审核、成片正式发布及客户交付分别按原流程验收。

500 MB 使用原 Vue 构建，在正常制作工作台于第一片后切断下一片请求，重载页面后选择同一文件，工作台读取 TOS 实际已收分片并继续。2 GB 在修订版 Flutter Web 使用原合成制作方身份办理并成功写入首片。浏览器重开后的机构选择和本地恢复驱动未闭环。此后由同一角色经正常 Vue 登录，从真实业务 API 查询原任务，用 Chromium 驱动续传剩余分片并申请合并。Vue 未另行建立第二笔上传。第二片曾仅获签名、没有发送 PUT，随后按同一原件和 UploadId 重签，TOS 只收到一次第二片。合成短信限额触发后的窗口处理仅发生在此次隔离库，未改认证代码或账号权限。

| 规格 | 原件字节 | 成功 PUT 次数 | 第 2 片至末片实际上传 | 后端整件读取校验 | 原上传任务 |
| --- | ---: | ---: | ---: | ---: | --- |
| 500 MB 过程稿 | 500,000,000 | 60 | 72.3 秒 | 93.8 秒 | 029a9177-fd74-49f9-a112-dc0ad9021348 |
| 2 GB 成片 | 2,000,000,000 | 239 | 295.6 秒 | 332.7 秒 | 220e5a43-5687-468c-8de5-c41cd2781f9d |

两个对象各合并一次、整件回读一次。后端确认原字节数、SHA-256 和 MP4 格式后，业务文件登记为 READY，完整性 VERIFIED，内容审核保持 PENDING。受控存储读取分别返回 64 KiB，Range 与对应原件一致，响应为 AES256。匿名及错误主体读取上传任务分别返回 401、404。两个测试对象按各自键删除，供应商 HEAD 复查均为 404。业务适配层对已删除对象返回通用供应商错误，故使用独立的供应商 HEAD 回执补证。两个临时数据库和服务均已停止。

| 规格 | 后端 RSS 峰值采样 | 浏览器 JS 堆峰值采样 | 后端校验临时文件峰值采样 |
| --- | ---: | ---: | ---: |
| 500 MB | 118.3 MiB | 12.3 MiB | 473.5 MiB |
| 2 GB | 106.2 MiB | 77.3 MiB | 1904.8 MiB |

500 MB 在 b95fab1c 上以实测速度完成。按该实测速度，2 GB 需要超过原固定 180 秒校验窗口，本批未先在旧窗口上多做一次 2 GB 回读。提交 96ceca67 按文件长度调整后端校验截止时间，500 MB 仍为 180 秒，2 GB 为 502 秒。Flutter 和 Vue 的完成请求最多等待 570 秒，其他接口时限、原摘要校验及审核门槛保持。修后后端 67 项、Flutter 23 项、Vue 17 项定向检查通过。两端网页构建成功，Vue 以真实源码路径重建后的登录页冒烟成功。2 GB 实际后端候选为 96ceca67。API 仍为 0.31.83-rc.1，迁移共 231 项。

本批预算上限 10 元，实测两件对象写入 2,500,000,000 字节，校验和范围读共返回 2,500,131,072 字节。按火山公开案例的 0.5 元/GB 估算公网下行约 1.25 元，实际费用还受请求、存储时长及账号抵扣影响。账单金额待火山费用中心核对。未开展桶生命周期自动清理实证，测试中的主动终止和删除回执已保留。未调用内容审核或 Seedream。原正式验收登记为 19 通过、124 部分、8 未运行。

阶段归档：[结构化回执](../testing/evidence/pm04-t2a-tos-large-20261207/RESULT.json) · [Vue 过程稿](../testing/evidence/pm04-t2a-tos-large-20261207/vue-complete.png) · [Flutter 首片中断](../testing/evidence/pm04-t2a-tos-large-20261207/flutter-paused.png) · [官方计费示例](https://docs.volcengine.com/docs/torch-object-storage/Billingoverview-2?lang=zh)
