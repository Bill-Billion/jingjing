import 'package:flutter/material.dart';
import '../account/account_session.dart';
import '../account/account_theme.dart';
import '../account/account_api.dart';
import '../projects/project_api.dart';
import '../projects/project_models.dart';
import 'trade_api.dart';
import 'trade_models.dart';
import 'trade_widgets.dart';

class ParticipationCheckoutPage extends StatelessWidget {
  const ParticipationCheckoutPage(
      {super.key, required this.agreementId, required this.agreementSha256});
  final String agreementId, agreementSha256;
  @override
  Widget build(BuildContext context) => TradeGate(
      returnRoute:
          '/trade/participation-checkout?agreementId=$agreementId&agreementSha256=$agreementSha256',
      builder: (s) =>
          _Checkout(session: s, id: agreementId, hash: agreementSha256));
}

class _Checkout extends StatefulWidget {
  const _Checkout(
      {required this.session, required this.id, required this.hash});
  final AccountSession session;
  final String id, hash;
  @override
  State<_Checkout> createState() => _CheckoutState();
}

class _CheckoutState extends State<_Checkout> {
  static const path = '/api/v1/trade/participation-checkout';
  late final api = TradeApi(widget.session);
  ProjectRecord? agreement, project;
  String? error;
  String channel = 'ALIPAY';
  bool busy = true;
  int ticket = 0;
  @override
  void initState() {
    super.initState();
    load();
  }

  Future<void> load() async {
    final t = ++ticket;
    setState(() => busy = true);
    try {
      final a = await ProjectsApi(widget.session)
          .record(widget.id, kind: 'PARTICIPATION');
      if (a.hash != widget.hash) {
        throw const AccountError(412, 'CONFIRMATION_VERSION_MISMATCH');
      }
      final p = await ProjectsApi(widget.session)
          .record(a.projectId!, kind: 'PROJECT');
      if (mounted && t == ticket) {
        setState(() {
          agreement = a;
          project = p;
          error = null;
        });
      }
    } catch (e) {
      if (mounted && t == ticket) {
        setState(() {
          agreement = null;
          project = null;
          error = tradeError(e);
        });
      }
    } finally {
      if (mounted && t == ticket) setState(() => busy = false);
    }
  }

  int get amount =>
      agreement?.data['amendment']?['cash_required_minor'] ??
      agreement?.data['fee_minor'] ??
      0;
  bool get pending => api.pending(path) != null;
  Future<void> submit() async {
    final epoch = widget.session.epoch, party = api.owner(), a = agreement;
    final recovering = pending;
    if (!recovering && (a == null || amount <= 0 || channel == 'CUSTODY' || project?.owner != party)) {
      return;
    }
    if (!await tradeConfirm(
            context, recovering ? '恢复原参演订单请求' : '按原参演约定建立付款订单', [
          if (project != null) tradeFact('参演项目', project!.data['title']),
          tradeFact('本次现金金额', tradeMoney(amount)),
          tradeFact('付款渠道', tradeChannel(channel)),
          const Text('确认后生成参演订单。付款和演出许可生效须分别完成。'),
        ]) ||
        !mounted) {
      return;
    }
    setState(() => busy = true);
    try {
      api.check(epoch, party);
      final result = recovering
          ? await api.retry(path)
          : await api.participationCheckout(a!.id, a.hash, channel);
      api.check(epoch, party);
      if (mounted) {
        await Navigator.pushReplacementNamed(
            context, '/trade/record?recordId=${result.id}');
      }
    } catch (e) {
      if (mounted) setState(() => error = tradeError(e, writing: true));
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  @override
  Widget build(BuildContext context) => tradeScaffold(
      context,
      '参演付款约定',
      [
        tradeHeading('按原约定付款', eyebrow: '参演约定 / 本次现金节点'),
        if (error != null) Text(error!),
        if (busy) const LinearProgressIndicator(),
        if (agreement != null)
          Container(
              padding: const EdgeInsets.all(24),
              margin: const EdgeInsets.only(bottom: 18),
              decoration: BoxDecoration(
                  color: AccountTheme.surface,
                  borderRadius: BorderRadius.circular(24)),
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                const Text('本次核定现金金额',
                    style: TextStyle(color: AccountTheme.muted, fontSize: 13)),
                const SizedBox(height: 10),
                Text(tradeMoney(amount), style: const TextStyle(
                    fontSize: 36, color: AccountTheme.accent, fontWeight: FontWeight.w700)),
                const SizedBox(height: 12),
                const Text('建立订单、付款核实和参演授权分别办理，不以本页金额代替到账结果。',
                    style: TextStyle(color: AccountTheme.muted, height: 1.6)),
              ])),
        if (agreement != null)
          tradeSection('本次已读取的约定', [
            tradeFact('合同版本', agreement!.version),
            tradeFact('核定现金金额', tradeMoney(amount)),
            tradeFact('原约定用途', agreement!.data['terms']?['permitted_uses']),
            if (project?.owner != api.owner())
              const Text('只有本项目出品方可按会签完成的约定建立付款订单。'),
            if (amount == 0) const Text('本次约定没有现金付款，不创建付款订单。'),
            DropdownButtonFormField<String>(
                initialValue: channel,
                decoration: const InputDecoration(labelText: '付款渠道'),
                items: const [
                  DropdownMenuItem(value: 'ALIPAY', child: Text('支付宝')),
                  DropdownMenuItem(
                      value: 'CUSTODY', enabled: false, child: Text('资金托管账户 · 当前服务未接通'))
                ],
                onChanged: busy || pending
                    ? null
                    : (v) => setState(() => channel = v!)),
          ]),
        if (pending) const Text('上次请求结果待核实。恢复时沿用原内容、渠道和请求编号。'),
        tradeButton('重新读取原约定', busy || pending ? null : load, outline: true),
        tradeButton(
            '查看参演条款与会签',
            busy || pending
                ? null
                : () => Navigator.pushNamed(context,
                    '/projects/participation?view=agreement&recordId=${widget.id}'),
            outline: true),
      ],
      locked: busy || pending,
      footer: FilledButton(
          onPressed: busy ||
                  (!pending &&
                      (agreement == null ||
                          amount <= 0 ||
                          channel == 'CUSTODY' ||
                          project?.owner != api.owner()))
              ? null
              : submit,
          child: Text(pending ? '恢复原订单请求' : '按原约定建立付款订单')));
}
