import '../rights/rights_widgets.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:provider/provider.dart';
import '../account/account_session.dart';
import '../account/account_api.dart' show AccountApi;
import '../account/account_theme.dart';
import '../account/app_visual.dart';
import '../pages/login/login_page.dart';
import '../supply/supply_widgets.dart';
import 'trade_models.dart';
import '../contracts/contract_text.dart';

Widget tradeScaffold(BuildContext context, String title, List<Widget> children,
        {bool locked = false,
        Widget? footer,
        VoidCallback? onBack,
        bool plaza = false,
        String lockedMessage = '操作结果尚未确认，请先恢复原请求核对。'}) =>
    PopScope(
        canPop: !locked,
        onPopInvokedWithResult: (didPop, result) {
          if (!didPop && locked) {
            ScaffoldMessenger.of(context)
                .showSnackBar(SnackBar(content: Text(lockedMessage)));
          }
        },
        child: AccountTheme(
            plaza: plaza,
            child: Scaffold(
                bottomNavigationBar: footer == null
                    ? null
                    : DecoratedBox(
                        decoration: const BoxDecoration(
                            color: AccountTheme.canvas,
                            border: Border(
                                top: BorderSide(color: AccountTheme.border))),
                        child: SafeArea(
                            top: false,
                            child: Center(
                                heightFactor: 1,
                                child: ConstrainedBox(
                                    constraints:
                                        const BoxConstraints(maxWidth: 560),
                                    child: Padding(
                                        padding: const EdgeInsets.fromLTRB(
                                            18, 10, 18, 12),
                                        child: SizedBox(
                                            width: double.infinity,
                                            child: footer)))))),
                appBar: AppBar(
                    title: Text(title),
                    leading: BackButton(onPressed: () {
                      if (onBack != null) {
                        onBack();
                        return;
                      }
                      if (locked) {
                        ScaffoldMessenger.of(context).showSnackBar(
                            SnackBar(content: Text(lockedMessage)));
                        return;
                      }
                      if (Navigator.canPop(context)) {
                        Navigator.pop(context);
                      } else {
                        Navigator.pushReplacementNamed(context, '/my');
                      }
                    })),
                body: SafeArea(
                    child:
                        Center(child: ConstrainedBox(constraints: const BoxConstraints(maxWidth: 560), child: ListView(padding: const EdgeInsets.fromLTRB(18, 20, 18, 0), children: [...children, const SizedBox(height: 24)])))))));

class TradeGate extends StatelessWidget {
  const TradeGate(
      {super.key, required this.builder, this.returnRoute = '/orders'});
  final Widget Function(AccountSession) builder;
  final String returnRoute;
  @override
  Widget build(BuildContext context) {
    final s = context.watch<AccountSession>();
    final allowed = s.isLoggedIn &&
        s.partyId != null &&
        s.isOwner &&
        s.selected?['membership']?['current_status'] == 'ACTIVE' &&
        !s.tradeAccessDenied &&
        !['SUSPENDED', 'CLOSED'].contains(s.party?['current_status']);
    return allowed
        ? KeyedSubtree(
            key: ValueKey('${s.epoch}:${s.partyId}:$returnRoute'),
            child: builder(s))
        : tradeScaffold(context, '订单与报价', [
            tradeSection('先确认办事身份', [
              supplyNote(!s.isLoggedIn
                  ? '登录后选择负责人身份，查看自己的报价、订单与付款记录。'
                  : s.tradeAccessDenied
                      ? '当前记录权限已失效，私有内容已清空。请重新核对当前身份。'
                      : '请先选择有效的个人或机构负责人身份。'),
              FilledButton(
                  onPressed: () => s.isLoggedIn
                      ? Navigator.pushNamed(context, '/account')
                      : Navigator.push(
                          context,
                          MaterialPageRoute(
                              builder: (_) =>
                                  LoginPage(returnRoute: returnRoute))),
                  child: const Text('前往账号与身份')),
              if (s.tradeAccessDenied)
                TextButton(
                    onPressed: () async {
                      try {
                        await s.retryTradeAccess();
                      } catch (_) {}
                    },
                    child: const Text('重新核对权限')),
            ])
          ]);
  }
}

Widget tradeHeading(String title, {String? eyebrow, double fontSize = 26}) =>
    Padding(
      padding: const EdgeInsets.only(bottom: 16),
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Semantics(header: true, child: Text(title,
          style: TextStyle(fontFamily: AccountTheme.sans,
            fontSize: fontSize.clamp(18.0, 26.0).toDouble(),
            height: 34 / 26, fontWeight: FontWeight.w700))),
        if (eyebrow != null && eyebrow.trim().isNotEmpty) ...[
          const SizedBox(height: 6),
          Text(eyebrow, style: const TextStyle(fontSize: 13,
            color: AccountTheme.muted, height: 20 / 13)),
        ],
      ]),
    );

/// V5.2 grouped information cards; callbacks and recovery flows stay unchanged.
Widget tradeSection(String title, List<Widget> children) => Container(
    margin: const EdgeInsets.only(bottom: 12),
    padding: const EdgeInsets.all(16),
    decoration: BoxDecoration(
        color: AccountTheme.surface,
        borderRadius: BorderRadius.circular(15),
        border: Border.all(color: AccountTheme.border)),
    child: Material(type: MaterialType.transparency,
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Text(title, style: const TextStyle(fontSize: 18, height: 25 / 18,
          fontWeight: FontWeight.w600)),
        const SizedBox(height: 8),
        ...children,
      ])));

Widget tradeFact(String label, Object? value, {bool accent = false}) =>
    Builder(builder: (context) {
      final name = Text(label, style: const TextStyle(
        fontSize: 14, height: 21 / 14, color: AccountTheme.muted));
      final detail = SelectableText('${value ?? '—'}', style: TextStyle(
        fontSize: 14, height: 21 / 14,
        color: accent ? AccountTheme.accent : AccountTheme.text,
        fontWeight: accent ? FontWeight.w600 : FontWeight.normal));
      final narrow = MediaQuery.sizeOf(context).width <= 340 || MediaQuery.textScalerOf(context).scale(14) > 20;
      return Padding(padding: const EdgeInsets.symmetric(vertical: 8),
        child: narrow
          ? Column(crossAxisAlignment: CrossAxisAlignment.start,
              children: [name, const SizedBox(height: 4), detail])
          : Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Expanded(flex: 2, child: name), const SizedBox(width: 12),
              Expanded(flex: 3, child: detail),
            ]));
    });
Widget tradeBanner(String title, String body,
        {IconData icon = Icons.hourglass_empty}) =>
    Container(
        margin: const EdgeInsets.only(bottom: 18),
        decoration: BoxDecoration(
            color: AccountTheme.selectedSurface,
            borderRadius: BorderRadius.circular(16)),
        child: Padding(
            padding: const EdgeInsets.all(16),
            child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Icon(icon, color: AccountTheme.accent, size: 20),
              const SizedBox(width: 12),
              Expanded(
                  child: Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                    Text(title,
                        style: const TextStyle(
                            color: AccountTheme.text,
                            fontSize: 16,
                            fontWeight: FontWeight.w700)),
                    const SizedBox(height: 8),
                    Text(body,
                        style: const TextStyle(
                            fontSize: 14,
                            height: 1.6,
                            color: AccountTheme.muted))
                  ]))
            ])));
Widget tradeStatus(TradeRecord r) =>
    appNotice(tradeStatuses[r.status] ?? r.status);
Widget tradeButton(String label, VoidCallback? action,
        {bool outline = false}) =>
    Padding(
        padding: const EdgeInsets.only(bottom: 12),
        child: outline
            ? OutlinedButton(onPressed: action, child: Text(label))
            : FilledButton(onPressed: action, child: Text(label)));
Widget tradeReference(String label, String id) => Row(
      children: [
        Expanded(child: tradeFact(label, shortSupplyId(id))),
        IconButton(
          tooltip: '复制$label',
          icon: const Icon(Icons.copy_outlined, size: 18),
          onPressed: () => Clipboard.setData(ClipboardData(text: id)),
        ),
      ],
    );

Future<bool> tradeConfirm(
        BuildContext context, String title, List<Widget> facts,
        {String backLabel = '返回核对', String confirmLabel = '确认办理'}) =>
    showDialog<bool>(
        context: context,
        builder: (c) => AlertDialog(
                title: Text(title),
                content: SingleChildScrollView(
                    child: Column(
                        mainAxisSize: MainAxisSize.min,
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: facts)),
                actions: [
                  TextButton(
                      onPressed: () => Navigator.pop(c, false),
                      child: Text(backLabel)),
                  FilledButton(
                      onPressed: () => Navigator.pop(c, true),
                      child: Text(confirmLabel))
                ])).then((v) => v == true);
// The native joint package uses the explicit loopback gateway. Ordinary builds
// keep the unconnected custody channel unavailable.
const isolatedCustodyCheckout = AccountApi.jointCheckout;

String tradeDate(dynamic v) =>
    DateTime.tryParse('$v')?.toLocal().toString().split('.').first ?? '$v';

String zonedTradeDate(dynamic value) {
  final local = DateTime.tryParse('$value')?.toLocal();
  if (local == null) return '$value';
  final offset = local.timeZoneOffset.inMinutes;
  final hours = (offset.abs() ~/ 60).toString().padLeft(2, '0');
  final minutes = (offset.abs() % 60).toString().padLeft(2, '0');
  return "${tradeDate(local)} (UTC${offset < 0 ? '-' : '+'}$hours:$minutes)";
}

List<Widget> tradeSpecificationFacts(Map<String, dynamic> spec) {
  if (spec['stock_license'] is Map) {
    return stockRightsFacts(tradeMap(spec['stock_license']));
  }
  if (spec['audition'] is Map) {
    final terms = spec['audition'];
    return [
      tradeFact('接单时限', '${terms['accept_hours']} 小时'),
      tradeFact(
          '约定材料', '${terms['photo_count']} 张照片 / ${terms['video_count']} 段视频'),
      tradeFact('明确收讫后确认期限', '${terms['acceptance_hours']} 小时'),
      tradeFact('付款窗口', '${terms['payment_window_minutes']} 分钟'),
      ContractText(value: terms['terms']),
      if (spec['additional_terms'] != null)
        ContractText(value: spec['additional_terms']),
      appNotice('此订单仅为试镜服务，不授予演出、数字人生产或商业代言权利。'),
    ];
  }
  if (spec.length == 2 && spec['version'] != null && spec['terms'] != null) {
    return [tradeFact('本次允许用途', spec['terms'])];
  }
  final service = spec['service'];
  if (service is! Map) {
    return [
      CopyrightFacts(
          terms: spec['copyright_terms'] is Map
              ? tradeMap(spec['copyright_terms'])
              : null),
      tradeFact('样片 / 成片',
          '${spec['sample_seconds']} 秒 / ${spec['final_seconds']} 秒'),
      tradeFact('修改次数', spec['revision_limit']),
      if (spec['customization_delivery'] != null) ...[
        tradeFact(
            '预览与中间付款顺序',
            spec['customization_delivery']['preview_payment_order'] ==
                    'SCRIPT_BEFORE_INTERIM'
                ? '脚本或图纸确认后支付中款40%，成片验收后支付尾款30%'
                : spec['customization_delivery']['preview_payment_order'] ==
                        'PREVIEW_BEFORE_INTERIM'
                    ? '正式预览确认后，按原订单补款'
                    : '沿用本单先中间付款、再预览的历史约定'),
        tradeFact(
            '明确收讫后的原约定期限',
            customizationAcceptanceLabel(
                tradeMap(spec['customization_delivery']))),
        tradeFact('取消约定', spec['customization_delivery']['cancellation_terms']),
      ]
    ];
  }
  return [
    tradeFact('服务对象', artistServiceNames[service['kind']]),
    if (service['hosting_months'] != null)
      tradeFact(
          '托管月数', '${service['hosting_months']} 个月；首次核实收款后起算，续期接已有期限，以服务记录为准'),
    if (service['halo_level'] != null)
      tradeFact('认证审核', 'L${service['halo_level']}；付费不等于审核通过'),
    if (service['kind'] == 'AVATAR_CREATION')
      tradeFact('约定重试', '${service['retry_limit']} 次；档案交付不代表长期模型训练成功'),
    tradeFact(
        '费用处理',
        service['failure_policy'] == 'REVIEW_FEE_NON_REFUNDABLE'
            ? '本次人工审核费不支持常规退款；付款不代表通过，补件不重复收费。'
            : '按原订单办理未交付退款，待退款与到账分别核对'),
    tradeFact(
        '服务规则 / 来源', '${service['rule_version']} / ${service['source_ref']}'),
  ];
}

List<Widget> tradeArtistFacts(Map<String, dynamic> source) => [
      tradeFact('服务', artistServiceNames[source['kind']]),
      tradeFact('真人档案', source['person_id']),
      tradeFact('具体数字人', source['avatar_id'] ?? '认证申请不绑定数字人'),
      tradeFact('原服务请求', source['service_id']),
    ];
