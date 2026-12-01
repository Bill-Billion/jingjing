# PM04 第一批前端交接 · 定位与 FE-06

共同起点为 [PR44](https://github.com/Bill-Billion/jingjing/pull/44) 的 `5b539a56`，已交付产品 `92322a16`。后端保留 `0.31.82-rc.1`、225 项迁移且末项 `0225`。请在现有前端工作范围独立交付并记录准确 SHA，本节为交接，认领由队友本人登记。App 定位可以立即开发，FE-06 同时对照现有入口。UI 集中设计留第三阶段。

## 试镜距离接口

[OpenAPI 契约](../../../contracts/openapi.yaml) · [后端权限和距离实现](../../../晶晶日上工程交接包/01_源码/backend_server/src/modules/auditions/distance.js) · [可复用的隔离测试](../../../晶晶日上工程交接包/01_源码/backend_server/test/audition-distance.integration.test.cjs)

- `POST /api/v1/discovery/auditions/distance` 是当次只读查询。使用本人账号的 Bearer 会话。无需 `Idempotency-Key`，禁止 `X-Acting-Party`，URL 无查询参数。经产品用途提示取得当次同意，再由用户触发系统前台位置授权，端上将经纬转换成 0.01 度整数网格。纬度范围 −9000 至 9000、经度 −18000 至 17999，端上处理 +180° 回绕，两极服务端正则化经度为 0。禁止上传或保存原始精确点，服务端不会把查询位置写入业务记录。
- `max_distance_km` 是 1–500 的整数。可选 `city` 和 `q` 限 100 字符，空值省略。分页可选 `limit` 为 1–100（默认 20）及上页 `cursor`。拿到 `data.items[].offer` 与 `distance_km` 后按“距声明服务区域约 N 公里”展示，`0` 表示同一格点而非人在当前位置。排序按距离桶及编号，游标仅在本人、同一网格、半径、城市和关键词下使用，有游标的空页继续请求。切账号、改查询、撤权或放弃定位时，清理旧距离、游标和迟到结果。
- 仅在已审核发布、仍可公开预约、具备合格有效时段且本人声明粗略服务区域的线下方案返回距离。正常手选、搜索与分页继续走既有城市接口（`GET /api/v1/discovery/search?kind=AUDITION&city=...` 等）。拒绝、点击取消、定位失败或关闭，均保持手选路径和无关购买可用。
- **联测需有两类样例。** 独立合成成年需求方主动定位或拒绝。合成供给方有可预约的线下公开服务，经正常提交和独审后由本人预先声明粗略网格。供给方登记和撤回目前已由现有 API 支持，本轮优先把买方 App 路径接通，也请核对供给端既有入口是否正确可用。
- 声明接口是 `GET/POST /api/v1/auditions/offers/{record_id}/distance-location`。本人供给方传 `X-Acting-Party`，写入另带 `If-Match` 及 `Idempotency-Key`。初次读得版本 0；旧版本冲突为 412，先读回。撤回传 `{"enabled":false}`，省略网格和同意。已撤回时原键重放返回现状。
- 真机一次补主动允许、仅粗略定位、拒绝/系统关闭、无匹配及权限变更。并核拒绝后不出现定位请求、手选城市与无关购买仍可用、断线失败有恢复方式。网络日志只截取脱敏字段及状态。

```json
{
  "origin": {"latitude_grid": 3000, "longitude_grid": 12000},
  "consent": {
    "purpose": "PUBLIC_AUDITION_DISTANCE",
    "notice_version": "audition-distance-v1",
    "accepted": true
  },
  "max_distance_km": 100,
  "city": "synthetic-city",
  "limit": 20
}
```

`DISTANCE_CONSENT_REQUIRED` 和 `INVALID_DISTANCE_GRID` 都回 400。401 走正常登录并重新核本人，400 `INVALID_CURSOR` 用当前合法条件从首屏查询。403 保留年龄或权限限制，勿通过换入口规避。503 保留手选与普通搜索。

## FE-06 合作

[FE-06 原任务](../../pm04/issues/PM04-FE-06.md) · [原需求冻结](../../pm04/PM04_REQUIREMENTS_FREEZE_20261118.md) · [监护同记录和恢复证据](../../pm04/qa18/ROUND_38_GUARDIAN_REFUND.md)

1. 复用 App 原 `contract_six_pages.dart`、`wallet/recharge_refunds.dart` 和 Vue 监护/退款入口。核本人确认、独审、撤回/异议、跨家庭、真实角色切换，核列表和已打开的页面都重读当前权限。撤回后关系历史仍可见，受保护子项需当前有效关系；主管复核及内部钱账保留原职责。
2. 排查青少年模式的主动休息提醒及多设备状态。现有 `GET /api/v1/guardians/links/{link_id}/usage` 提供 `rest_reminder_minutes`，继续使用服务端时段和会话。只展示阈值和“读取使用量”不足以证明已有主动提醒，按实际正常端核定。未启动真实适龄内容池。
3. 核有监护时的适龄预览、拒绝和撤权后缓存清理，及无合格监护的已知未成年人在公开目录上的引导。保留本人历史记录、隐私、原退款查询入口。经营、付款及重放门禁以服务端为准，监护同意继续为记录。
4. 核原退款从合格关系、原消费/充值来源到独审、失败恢复、原路结果的同案证据。已受理、已审核和已到账分别显示。有真实联测或外部阻断时单列。
5. 记录发现的功能、交互、信息层级、视觉、文案和业务规则问题。保留入口、角色、场景、截图、影响及预期。许可名称、财务显示和较大结构问题先进入集中清单。只修本轮确认的功能缺口。

请回执准确提交、App/Web 相关运行源码、实际用例和结果、已知阻断及后端协作事项。双方集中交付后安排联合验收。保留原规则和历史证据，真实儿童数据、收费和生产不在本批。
