import '../rights/rights_widgets.dart';
import 'package:flutter/material.dart';
import '../account/account_session.dart';
import '../account/account_api.dart';
import '../operations/operation_widgets.dart';
import '../account/account_theme.dart';
import '../account/app_visual.dart';
import '../contracts/contract_text.dart';
import '../contracts/contract_api.dart' show isContractId;
import '../supply/supply_widgets.dart';
import '../supply/supply_api.dart';
import '../supply/supply_files.dart';
import 'alipay_sandbox.dart';
import 'trade_api.dart';
import 'trade_models.dart';
import 'trade_widgets.dart';
import 'trade_refund_form.dart';
import '../gigs/gig_models.dart';
import '../gigs/gig_widgets.dart';
import '../production/production_api.dart';
import '../production/production_models.dart';
import '../production/fulfillment_api.dart';
import '../production/fulfillment_models.dart';

Widget _tradeReadPanel(String title, List<Widget> children) => Container(
    width: double.infinity,
    margin: const EdgeInsets.only(bottom: 20),
    padding: const EdgeInsets.all(16),
    decoration: BoxDecoration(color: AccountTheme.surface,
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: AccountTheme.border)),
    child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Text(title, style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w700)),
      const SizedBox(height: 12),
      ...children,
    ]));

Widget _tradeSubjectCard(String title, String subtitle) => Container(
    margin: const EdgeInsets.only(bottom: 20),
    padding: const EdgeInsets.symmetric(vertical: 16),
    decoration: const BoxDecoration(
        border: Border(bottom: BorderSide(color: AccountTheme.border))),
    child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
      Container(width: 60, height: 80,
          decoration: BoxDecoration(color: AccountTheme.surface,
              borderRadius: BorderRadius.circular(10)),
          child: const Icon(Icons.description_outlined, color: AccountTheme.muted)),
      const SizedBox(width: 12),
      Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text(title, style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w700)),
        const SizedBox(height: 8),
        Text(subtitle, style: const TextStyle(fontSize: 12, height: 1.6,
            color: AccountTheme.muted)),
      ])),
    ]));

// V5 order and cashier pages. Details return to the shared five-tab shell.
class TradeRecordsPage extends StatelessWidget {
  const TradeRecordsPage({super.key, this.kind = 'ORDER'});
  final String kind;
  @override
  Widget build(BuildContext context) => TradeGate(
      returnRoute: '/orders?kind=$kind',
      builder: (s) => _TradeList(
          session: s,
          kind: ['ORDER', 'QUOTE', 'LEGACY', 'PAYMENT', 'REFUND'].contains(kind)
              ? kind
              : 'ORDER'));
}

class _TradeList extends StatefulWidget {
  const _TradeList({required this.session, required this.kind});
  final AccountSession session;
  final String kind;
  @override
  State<_TradeList> createState() => _TradeListState();
}

class _TradeListState extends State<_TradeList> {
  late final api = TradeApi(widget.session);
  late String kind = widget.kind;
  final items = <TradeRecord>[];
  String? cursor, error;
  bool busy = false;
  int ticket = 0;
  @override
  void initState() {
    super.initState();
    load();
  }

  Future<void> load({bool more = false}) async {
    final t = ++ticket;
    setState(() {
      busy = true;
      error = null;
      if (!more) {
        items.clear();
        cursor = null;
      }
    });
    try {
      final page = await api.page(kind, cursor: more ? cursor : null);
      if (!mounted || t != ticket) return;
      setState(() {
        items.addAll(
            page.items.where((r) => !items.any((old) => old.id == r.id)));
        cursor = page.nextCursor;
      });
    } catch (e) {
      if (mounted && t == ticket) {
        setState(() {
          items.clear();
          cursor = null;
          error = tradeError(e);
        });
      }
    } finally {
      if (mounted && t == ticket) setState(() => busy = false);
    }
  }

  Future<void> open(TradeRecord r) async {
    await Navigator.pushNamed(context, '/trade/record?recordId=${r.id}');
    if (mounted) load();
  }

  Future<void> restore(String path) async {
    setState(() => busy = true);
    try {
      final r = await api.retry(path);
      if (!mounted) return;
      ScaffoldMessenger.of(context)
        ..clearSnackBars()
        ..removeCurrentSnackBar();
      setState(() => busy = false);
      await open(r);
    } catch (e) {
      if (mounted) setState(() => error = tradeError(e, writing: true));
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  @override
  Widget build(BuildContext context) => tradeScaffold(
      context,
      '订单与报价',
      [
        tradeHeading('订单目录', fontSize: 28),
        Text(
            '当前身份：${widget.session.party?['display_name'] ?? shortSupplyId(api.owner())}',
            style: const TextStyle(fontSize: 16, color: AccountTheme.muted)),
        const SizedBox(height: 16),
        SegmentedButton<String>(
            segments: const [
              ButtonSegment(value: 'ORDER', label: Text('订单')),
              ButtonSegment(value: 'QUOTE', label: Text('报价')),
              ButtonSegment(value: 'LEGACY', label: Text('旧记录'))
            ],
            selected: {
              ['ORDER', 'QUOTE', 'LEGACY'].contains(kind) ? kind : 'ORDER'
            },
            onSelectionChanged: busy || widget.session.tradePending.isNotEmpty
                ? null
                : (v) {
                    setState(() => kind = v.first);
                    load();
                  }),
        const SizedBox(height: 16),
        for (final op in widget.session.tradePending)
          tradeSection('有操作结果待核实', [
            appNotice('原请求内容与编号已保留，先恢复核对，再办理新的操作。'),
            if (op['resultId'] != null) tradeFact('已知结果编号', op['resultId']),
            tradeButton('恢复原请求核对', busy ? null : () => restore(op['path'])),
          ]),
        if (error != null) supplyNote(error!, error: true),
        if (error?.contains('个人月度限额') == true)
          tradeButton(
              '查看个人月度限额', () => Navigator.pushNamed(context, '/wallet/limits'),
              outline: true),
        if (busy) const LinearProgressIndicator(),
        if (!busy && items.isEmpty && error == null)
          tradeSection('暂无${tradeKinds[kind]}',
              [supplyNote('当前身份还没有这类记录。报价由服务提供方在网页建立并经独立审核。')]),
        for (final r in items)
          Container(
              padding: const EdgeInsets.symmetric(vertical: 16),
              decoration: const BoxDecoration(border: Border(
                  bottom: BorderSide(color: AccountTheme.border))),
              child: LayoutBuilder(builder: (context, constraints) {
                final stacked = constraints.maxWidth < 340 ||
                    MediaQuery.textScalerOf(context).scale(14) > 16.8;
                final amount = Text(tradeMoney(r.amount),
                    softWrap: true,
                    textAlign: TextAlign.right,
                    style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w600));
                return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Container(width: 60, height: 80,
                    decoration: BoxDecoration(color: AccountTheme.surface,
                        borderRadius: BorderRadius.circular(10)),
                    child: const Icon(Icons.description_outlined,
                        color: AccountTheme.muted)),
                const SizedBox(width: 12),
                Expanded(child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text(r.title, style: const TextStyle(
                      fontSize: 16, fontWeight: FontWeight.w700)),
                  const SizedBox(height: 4),
                  Text('${tradeKinds[r.kind]} · ${shortSupplyId(r.id)}',
                      style: const TextStyle(fontSize: 11, color: AccountTheme.muted)),
                  const SizedBox(height: 6),
                  Text(r.displayStatus,
                      style: const TextStyle(fontSize: 12, color: AccountTheme.accent)),
                  if (r.kind == 'ORDER')
                    Text('原单记账收款 ${tradeMoney(r.data['financial']['received_minor'])}',
                        style: const TextStyle(fontSize: 11, color: AccountTheme.muted)),
                  if (r.kind == 'LEGACY')
                    const Text('历史依据，不代表渠道已确认到账',
                        style: TextStyle(fontSize: 11, color: AccountTheme.muted)),
                  TextButton(onPressed: busy ? null : () => open(r),
                      child: Text('查看${tradeKinds[r.kind]}')),
                ])),
                if (!stacked) ...[
                  const SizedBox(width: 8),
                  SizedBox(width: constraints.maxWidth * .28, child: amount),
                ],
              ]),
                if (stacked) ...[
                  const SizedBox(height: 8),
                  Align(alignment: Alignment.centerRight, child: amount),
                ],
              ]);
              })),
        const Padding(
            padding: EdgeInsets.symmetric(vertical: 12),
            child: Text('按当前已授权身份查看，可切换订单、报价或旧记录。暂不支持跨类别、按角色或状态汇总筛选。',
                style: TextStyle(fontSize: 11, color: AccountTheme.muted))),
        tradeButton('重新读取', busy ? null : () => load(), outline: true),
        if (cursor != null)
          tradeButton('加载更多', busy ? null : () => load(more: true),
              outline: true),
        tradeButton(
            '查看剧本许可',
            widget.session.tradePending.isNotEmpty
                ? null
                : () => Navigator.pushNamed(context, '/licensing'),
            outline: true),
      ],
      locked: busy || widget.session.tradePending.isNotEmpty);
}

class TradeRecordPage extends StatelessWidget {
  const TradeRecordPage(
      {super.key,
      required this.recordId,
      this.section,
      this.installmentKey,
      this.customizationSourceCurrent});
  final String recordId;
  final String? section;
  final String? installmentKey;
  final bool? customizationSourceCurrent;
  @override
  Widget build(BuildContext context) => TradeGate(
      returnRoute:
          '/trade/record?recordId=$recordId${section == null ? '' : '&section=$section'}${installmentKey == null ? '' : '&installmentKey=${Uri.encodeQueryComponent(installmentKey!)}'}',
      builder: (s) => _TradeDetail(
          session: s,
          id: recordId,
          section: section,
          installmentKey: installmentKey,
          customizationSourceCurrent: customizationSourceCurrent));
}

final _refundReconciliationPath = RegExp(
    r'^/api/v1/trade/refunds/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/reconciliation$');

class _TradeDetail extends StatefulWidget {
  const _TradeDetail(
      {required this.session,
      required this.id,
      this.section,
      this.installmentKey,
      this.customizationSourceCurrent});
  final AccountSession session;
  final String id;
  final String? section;
  final String? installmentKey;
  final bool? customizationSourceCurrent;
  @override
  State<_TradeDetail> createState() => _TradeDetailState();
}

class _TradeDetailState extends State<_TradeDetail> {
  late final api = TradeApi(widget.session);
  TradeRecord? record;
  String? paymentStage;
  Map<String, dynamic>? couponPreview;
  String? couponQuoteHash;
  List<TradeRecord> payments = [], refunds = [];
  List<ProductionRecord> projects = [];
  final fulfillments = <String, ProductionFulfillment>{};
  String? productionNotice;
  String? error;
  bool busy = false;
  bool cashierConfirmed = false;
  List<String> evidence=[];
  late final evidenceApi=SupplyApi(widget.session);

  bool canCollect(TradeRecord r) => canLaunchStockAlipay(r) ||
    widget.session.api.isolatedCommerce &&
    r.quote['commerce']?['payee_party_id']==r.merchant &&
    r.quote['commerce']?['responsible_party_id']==r.merchant &&
    r.quote['commerce']?['mode']=='SELF_OPERATED' && r.quote['commerce']?['simulation']==true;

  List<Map<String, dynamic>> contractFacts(TradeRecord r) {
    final rows = r.data['contract_facts'];
    if (rows == null) return const [];
    tradeRequire(rows is List);
    return (rows as List).map(tradeMap).toList();
  }

  Widget externalDocuments(TradeRecord r) {
    final facts = contractFacts(r);
    bool recorded(String? key)=> facts.any((e)=>e['key']==key && e['status']!='REJECTED');
    final signed=facts.any((e)=>e['key']==null && e['status']=='VERIFIED');
    final path='/api/v1/trade/orders/${r.id}/contract-facts';
    Widget send(String? key,int amount,String label) => tradeButton(label,locked||evidence.length!=1?null:() async {
       final file=evidence.single;
       await mutate(label,path,()=>api.write(path,{
         'evidence_asset_id':file,'installment_key':key,'amount_minor':amount,
         'contract_sha256':r.data['contract']['content_sha256']
       },version:r.version,kind:'ORDER'),facts:[
         tradeFact('合同',r.title),tradeFact('款项接收方',shortSupplyId(r.merchant)),
         if(key!=null) tradeFact('凭证金额',tradeMoney(amount)),
         const Text('仅供独立核验。不会扣款或自动确认履约。')
       ]);
       if(mounted && error==null)setState(()=>evidence=[]);
    });
    return tradeSection('外部合同与凭证',[
      const Text('费用由合同双方直接结算。签署件与各期付款凭证分开提交，不计入平台收款、充值或积分。'),
      tradeFact('付款方',shortSupplyId(r.buyer!)),tradeFact('收款方',shortSupplyId(r.merchant)),
      for(final f in facts)...[
        tradeFact(f['key']==null?'合同签署件':'第${f['key']}期 · ${tradeMoney(f['amount_minor'])}',
          const {'VERIFIED':'已核验','REJECTED':'已退回','SUBMITTED':'待独立核验'}[f['status']]??'待确认'),
        if(f['reason']!=null) Text(f['reason']),
      ],
      if(r.status=='OPEN' && r.isBuyer(api.owner()) && (!recorded(null)||signed && tradeInstallments(r.quote).any((i)=>!recorded(i['key']))))...[
        const Text('请上传一份与本合同相符的私有凭证，再选择对应操作。'),
        SupplyFiles(api:evidenceApi,purpose:'REVIEW_EVIDENCE',ids:evidence,enabled:!locked,onChanged:(v)=>setState(()=>evidence=v)),
        if(!recorded(null))send(null,0,'提交已签合同'),
        if(signed)for(final i in tradeInstallments(r.quote))if(!recorded(i['key']))
          send(i['key'],installmentAmount(i),'提交付款凭证 · ${installmentLabel(r,i)}'),
      ]
    ]);
  }
  int ticket = 0;
  final transaction = TextEditingController();
  @override
  void initState() {
    super.initState();
    load();
  }

  @override
  void dispose() {
    transaction.dispose();
    super.dispose();
  }

  Future<void> load() async {
    final t = ++ticket;
    setState(() {
      busy = true;
      record = null;
      paymentStage = null;
      payments = [];
      refunds = [];
      projects = [];
      fulfillments.clear();
      productionNotice = null;
      error = null;
      cashierConfirmed = false;
    });
    try {
      final r = await api.record(widget.id);
      List<TradeRecord> ps = [], rs = [];
      String? stage;
      if (r.kind == 'PAYMENT' && r.orderId != null) {
        try {
          final order = await api.record(r.orderId!);
          if (order.kind == 'ORDER' && order.id == r.orderId &&
              order.buyer == r.buyer && order.merchant == r.merchant) {
            for (final step in tradeInstallments(order.quote)) {
              if (step['key'] == r.data['installment_key']) {
                stage = installmentLabel(order, step);
              }
            }
          }
        } on AccountError {
          // The payment remains readable without inferring terms from its key.
          stage = null;
        }
      }
      if (r.kind == 'ORDER' && widget.section != 'contract') {
        ps =
            (await api.all('PAYMENT')).where((p) => p.orderId == r.id).toList();
        rs = (await api.all('REFUND')).where((p) => p.orderId == r.id).toList();
        if (tradeRows(r.quote['lines'])
            .any((l) => l['line_kind'] == 'PRODUCTION')) {
          try {
            projects = (await ProductionApi(widget.session).all())
                .where((p) => p.orderId == r.id)
                .toList();
            for (final p in projects.where(fulfillmentProject)) {
              fulfillments[p.id] =
                  await ProductionApi(widget.session).fulfillment(p);
            }
          } on AccountError catch (e) {
            productionNotice = productionError(e);
          }
        }
      }
      if (!mounted || t != ticket) return;
      setState(() {
        if (r.kind == 'QUOTE' && r.status == 'ACCEPTED' && r.orderId != null) {
          couponPreview = null;
          couponQuoteHash = null;
        }
        record = r;
        paymentStage = stage;
        payments = ps;
        refunds = rs;
        transaction.text =
            r.kind == 'PAYMENT' ? (r.data['transaction_id'] ?? '') : '';
      });
    } catch (e) {
      if (mounted && t == ticket) setState(() => error = tradeError(e));
    } finally {
      if (mounted && t == ticket) setState(() => busy = false);
    }
  }

  bool get locked =>
      busy ||
      widget.session.tradePending.isNotEmpty ||
      widget.session.pendingForPrefix('/api/v1/redemption/').isNotEmpty;

  bool get staleCoupon =>
      couponPreview != null &&
      (record?.status != 'APPROVED' || couponQuoteHash != record?.hash);

  Map<String, dynamic> effectiveQuote(TradeRecord r) =>
      r.kind == 'QUOTE' && couponQuoteHash == r.hash && couponPreview != null
          ? tradeMap(couponPreview!['adjusted_quote'])
          : r.quote;

  bool canSelectCoupon(TradeRecord r) =>
      r.kind == 'QUOTE' &&
      r.status == 'APPROVED' &&
      r.isBuyer(api.owner()) &&
      r.quote['channel'] != 'APPLE' &&
      r.quote['customization'] != null &&
      r.quote['customization_change'] == null &&
      r.quote['cocreation'] == null &&
      r.quote['discount'] == null &&
      r.quote['transaction_model'] == 'PLATFORM_PRINCIPAL' &&
      r.lines.length == 1 &&
      r.lines.single['product_profile']?['type'] == 'PRIVATE_CUSTOMIZATION';

  Future<void> selectCoupon(TradeRecord r) async {
    final epoch = widget.session.epoch, party = api.owner();
    final result = await Navigator.pushNamed(
        context, '/redemption?view=grants&quoteId=${r.id}');
    if (!mounted || result == null) return;
    try {
      api.check(epoch, party);
      final value = tradeMap(result),
          adjusted = tradeMap(value['adjusted_quote']);
      validateTradeQuoteData(adjusted);
      tradeRequire(value['quote_id'] == r.id &&
          isContractId('${value['hold_id']}') &&
          value['hold_version'] is int &&
          value['hold_version'] >= 1 &&
          RegExp(r'^[a-f0-9]{64}$')
              .hasMatch('${value['adjusted_quote_sha256']}') &&
          adjusted['discount']['hold_id'] == value['hold_id'] &&
          adjusted['discount']['original_quote_sha256'] == r.hash &&
          adjusted['discount']['original_total_minor'] == r.amount &&
          tradeSame(adjusted['discount']['original_lines'], r.lines));
      setState(() {
        couponPreview = value;
        couponQuoteHash = r.hash;
        error = null;
      });
    } catch (e) {
      if (mounted) setState(() => error = tradeError(e));
    }
  }

  Future<void> releaseCoupon() async {
    final preview = couponPreview;
    if (preview == null) return;
    final epoch = widget.session.epoch, party = api.owner();
    final path = '/api/v1/redemption/holds/${preview['hold_id']}/release';
    if (!await tradeConfirm(context, '释放本次权益预留', [
          const Text('释放后返回原报价金额，不形成订单。'),
        ]) ||
        !mounted) {
      return;
    }
    setState(() => busy = true);
    try {
      api.check(epoch, party);
      if (widget.session.pending('POST', path, actingParty: party) != null) {
        await api.record(preview['quote_id']);
        api.check(epoch, party);
        await widget.session.read(
            '/api/v1/redemption/grants/${preview['adjusted_quote']['discount']['grant_id']}',
            actingParty: party);
        api.check(epoch, party);
      }
      final result = await widget.session.write('POST', path,
          actingParty: party,
          body: {},
          version: preview['hold_version'], validate: (r) {
        tradeRequire(r['id'] == preview['hold_id'] &&
            r['kind'] == 'COUPON_HOLD' &&
            r['current_status'] == 'RELEASED' &&
            r['owner_party_id'] == party);
      });
      api.check(epoch, party);
      tradeRequire(result['current_status'] == 'RELEASED');
      if (mounted) setState(() => couponPreview = null);
    } catch (e) {
      if (mounted) setState(() => error = tradeError(e, writing: true));
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  Map<String, dynamic>? get rewardSelection => couponPreview == null
      ? null
      : {
          'hold_id': couponPreview!['hold_id'],
          'adjusted_quote_sha256': couponPreview!['adjusted_quote_sha256'],
        };
  Future<void> mutate(
      String title, String path, Future<TradeRecord> Function() action,
      {List<Widget> facts = const [],
      Future<TradeRecord> Function(TradeRecord, int, String)? afterFreshWrite}) async {
    final epoch = widget.session.epoch, p = api.owner();
    final pending = api.pending(path);
    if (!await tradeConfirm(context, pending == null ? title : '恢复原操作核对', [
          ...facts,
          if (pending != null) const Text('系统使用原请求编号、原内容与原版本核对，不另建相同操作。'),
        ]) ||
        !mounted) {
      return;
    }
    try {
      api.check(epoch, p);
    } catch (_) {
      return;
    }
    setState(() {
      busy = true;
      error = null;
    });
    try {
      var result = await (pending != null ? api.retry(path) : action());
      if (!mounted) return;
      if (pending == null && afterFreshWrite != null) {
        api.check(epoch, p);
        result = await afterFreshWrite(result, epoch, p);
        if (!mounted) return;
        api.check(epoch, p);
      }
      ScaffoldMessenger.of(context)
        ..clearSnackBars()
        ..removeCurrentSnackBar();
      setState(() => busy = false);
      if (result.id != widget.id) {
        await Navigator.pushReplacementNamed(
            context, '/trade/record?recordId=${result.id}');
      } else {
        await load();
      }
    } catch (e) {
      if (!mounted) return;
      if (e is AccountError && e.status == 412) {
        await load();
        if (mounted) {
          setState(() => error = '记录已更新，已重新读取。请核对最新内容并重新确认，旧决定不会重放。');
        }
      } else {
        setState(() => error = tradeError(e, writing: true));
      }
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  Future<void> open(String id,
      {String? section, String? installmentKey}) async {
    await Navigator.pushNamed(context,
        '/trade/record?recordId=$id${section == null ? '' : '&section=$section'}${installmentKey == null ? '' : '&installmentKey=${Uri.encodeQueryComponent(installmentKey)}'}');
    if (mounted) load();
  }

  TradeRecord? installmentPayment(Map<String, dynamic> installment) {
    final existing = payments
        .where((p) =>
            p.data['installment_key'] == installment['key'] &&
            p.status != 'CLOSED')
        .toList();
    return existing.isEmpty ? null : existing.last;
  }

  int installmentAmount(Map<String, dynamic> installment) =>
      tradeRows(installment['allocations'])
          .fold(0, (total, row) => total + (row['amount_minor'] as int));

  bool canLaunchStockAlipay(TradeRecord order) =>
      alipayStockOrder(widget.session.api.transferEndpoint, order.quote, order.merchant);

  Future<TradeRecord> _launchFreshAlipayPayment(
      TradeRecord record, int epoch, String buyer) async {
    await launchAlipay(record, buyer);
    api.check(epoch, buyer);
    if (!mounted) return record;
    try {
      return await api.reconcile(record);
    } on AccountError {
      api.check(epoch, buyer);
      // Keep the original record available when the result cannot be verified.
      return record;
    }
  }

  Future<void> createInstallmentPayment(
          TradeRecord order, Map<String, dynamic> installment) =>
      mutate('建立指定节点付款记录', '/api/v1/trade/payments', () async {
        final epoch = widget.session.epoch, buyer = api.owner();
        if (canLaunchStockAlipay(order) &&
            !(await alipayAvailable())) {
          throw AccountError(503, alipayTrialEnabled ? 'ALIPAY_UNAVAILABLE' : 'ALIPAY_SANDBOX_UNAVAILABLE');
        }
        api.check(epoch, buyer);
        return api.payment(order, installment['key']);
      },
          afterFreshWrite:
              canLaunchStockAlipay(order) && installment['key'] == 'stock'
                  ? (payment, epoch, buyer) {
                      tradeRequire(payment.orderId == order.id &&
                          payment.amount == installmentAmount(installment));
                      return _launchFreshAlipayPayment(payment, epoch, buyer);
                    }
                  : null,
          facts: [
            tradeFact('订单', order.title),
            tradeFact('付款阶段', installmentLabel(order, installment)),
            tradeFact('本次金额', tradeMoney(installmentAmount(installment))),
            tradeFact('付款渠道', tradeChannel(order.quote['channel'])),
            Text(const bool.fromEnvironment('CLIENT_TEST_ONLY')
                ? '接下来选择模拟付款结果，不会真实扣款。'
                : canLaunchStockAlipay(order)
                    ? (alipayTrialEnabled ? '即将打开支付宝，确认后将实际扣款。请核对收款方和本次金额。' : '接下来打开支付宝沙箱，不会真实扣款。结果以服务器核对为准。')
                    : '此操作不会在客户端发起实际支付。')
          ]);

  Future<void> cancel() async {
    var input = '';
    final reason = await showDialog<String>(
        context: context,
        builder: (c) => AlertDialog(
                title: Text(record?.status == 'REWARD_FUNDED'
                    ? '取消订单并释放制作权益'
                    : '取消未付款订单'),
                content: TextField(
                    onChanged: (value) => input = value,
                    maxLength: 2000,
                    maxLines: 4,
                    decoration: const InputDecoration(labelText: '请填写取消理由')),
                actions: [
                  TextButton(
                      onPressed: () => Navigator.pop(c),
                      child: const Text('返回')),
                  FilledButton(
                      onPressed: () => Navigator.pop(c, input.trim()),
                      child: const Text('核对取消'))
                ]));
    if (!mounted || reason == null || reason.isEmpty) return;
    final r = record!;
    await mutate('确认取消订单', '/api/v1/trade/orders/${r.id}/cancellation',
        () => api.cancel(r, reason),
        facts: [Text(reason)]);
  }

  List<Widget> quoteView(TradeRecord r, {bool order = false}) {
    final d = effectiveQuote(r);
    return [
      if (!order)
        _tradeSubjectCard(r.title, '本次报价 · ${tradeStatuses[r.status] ?? r.status}'),
      if (!order)
        _tradeReadPanel('本次合同总价', [
          Text(tradeMoney(d['total_minor']),
              style: const TextStyle(
                  fontSize: 28, fontWeight: FontWeight.w700, height: 1.3)),
          const SizedBox(height: 8),
          supplyNote('按本次用途与期限单独约定'),
        ]),
      if (!order)
        tradeBanner(
            tradeStatuses[r.status] ?? r.status,
            r.status == 'APPROVED'
                ? '买方确认后形成订单，付款和签署另行办理。'
                : '仅独立审核通过且在有效期内的指定买方可以确认。'),
      if (!order && (canSelectCoupon(r) || couponPreview != null))
        tradeSection('制作权益抵扣', [
          if (couponPreview == null)
            appNotice('选择本人可用权益后，先核对服务器保存的抵扣金额、差额和付款节点。'),
          if (couponPreview != null)
            appNotice('本次权益已预留，以下金额及节点为本次实际预览。按原预留确认后形成订单，超时由服务器重新核验。'),
          if (staleCoupon) appNotice('原报价已经变化。本次已知预留仍保留，请先释放，再按当前报价重新选择权益。'),
          if (couponPreview == null)
            tradeButton('选择可用制作权益', locked ? null : () => selectCoupon(r),
                outline: true),
          if (couponPreview != null)
            tradeButton(
                '释放本次权益预留',
                busy || widget.session.tradePending.isNotEmpty
                    ? null
                    : releaseCoupon,
                outline: true),
        ]),
      if (d['discount'] is Map)
        tradeSection('本单制作权益与差额', [
          tradeFact('原报价', tradeMoney(d['discount']['original_total_minor'])),
          tradeFact('权益抵扣', tradeMoney(d['discount']['discount_minor'])),
          tradeFact('本单现金金额', tradeMoney(d['total_minor']), accent: true),
          appNotice(d['discount']['coverage'] == 'FULL'
              ? '全额覆盖，开工时核销；不虚构现金收款或提现。'
              : '分期只按抵扣后差额办理，具体金额以下方原节点为准。'),
          appNotice('退款按原权益约定处理，已使用抵扣不返现。'),
        ]),
      if (d['artist_service'] != null)
        tradeSection(
            '对应的真人与服务', tradeArtistFacts(tradeMap(d['artist_service']))),
      if (d['customization'] != null)
        tradeSection('对应的正式故事', [
          tradeFact('需求编号', shortSupplyId(d['customization']['request_id'])),
          tradeFact(
              '正式提交编号', shortSupplyId(d['customization']['submission_id'])),
          if (widget.customizationSourceCurrent == false)
            appNotice('这份报价对应历史故事版本，不可确认新订单。'),
          appNotice('报价固定到这一版正式故事，故事正文不会复制到交易列表。'),
        ]),
      if (d['marketplace_finance'] != null)
        marketplaceFacts(d['marketplace_finance']),
      if (d['commercial'] != null)
        tradeSection('原商业接单约定', [
          tradeFact('约定编号', d['commercial']['offer_id']),
          gigScopeFacts(gigMap(d['commercial']['scope'])),
          gigCommissionFacts(gigMap(d['commercial']['commission']),
              marketplace: d['commercial']['marketplace_terms']),
          tradeFact(
              '公开入榜', d['commercial']['ranking_opt_in'] ? '明确选择参与' : '不参与'),
          ExpansionTile(
              title: const Text('完整商业原约定'),
              children: [gigParagraph(d['commercial']['terms'])]),
          tradeButton(
              '查看商业接单约定',
              locked
                  ? null
                  : () => Navigator.pushNamed(context,
                      '/gigs/record?recordId=${d['commercial']['offer_id']}'),
              outline: true),
        ]),
      tradeSection('交易双方', [
        tradeFact('提供方', shortSupplyId(r.merchant)),
        tradeFact('买方', r.buyer == null ? '—' : shortSupplyId(r.buyer!)),
        const Divider(),
        tradeFact(
            '交易模式',
            d['transaction_model'] == 'DIRECT_SUPPLIER'
                ? '由服务提供方直接履约'
                : '平台作为交易主体')
      ]),
      if (d['customization'] != null || d['customization_copyright'] != null)
        CopyrightFacts(
            snapshot: d['customization_copyright'] is Map
                ? tradeMap(d['customization_copyright'])
                : null),
      tradeSection('报价明细', [
        for (final l in tradeRows(d['lines'])) ...[
          tradeFact(l['title'], tradeMoney(l['total_minor']), accent: true),
          tradeFact(
              '数量 / 单价', '${l['quantity']} × ${tradeMoney(l['unit_minor'])}'),
          const Divider()
        ],
        tradeFact('总计', tradeMoney(d['total_minor']), accent: true)
      ]),
      Container(
          decoration: const BoxDecoration(
              border: Border(bottom: BorderSide(color: AccountTheme.border))),
          child: ExpansionTile(
              tilePadding: EdgeInsets.zero,
              title: const Text('合同规格'),
              subtitle: const Text('查看交付规格与修改约定'),
              childrenPadding: EdgeInsets.zero,
              children: [
                for (final l in tradeRows(d['lines']))
                  tradeSection('服务规格 · ${l['title']}', [
                    tradeFact('档位 / 版本',
                        tradeSpecificationTitle(tradeMap(l['specification']))),
                    ...tradeSpecificationFacts(tradeMap(l['specification'])),
                    if (l['specification']['deliverables'] is List)
                      tradeFact(
                          '交付内容',
                          (l['specification']['deliverables'] as List)
                              .join('\n')),
                    ExpansionTile(title: const Text('完整服务条款'), children: [
                      Padding(
                          padding: const EdgeInsets.all(12),
                          child:
                              ContractText(value: l['specification']['terms']))
                    ]),
                  ]),
              ])),
      tradeSection('付款节点', [
        if (tradeInstallments(d).isEmpty)
          appNotice('制作权益已覆盖全额，无现金付款节点；开工时核销，不产生现金收款或可提现余额。'),
        for (final i in tradeInstallments(d))
          if (!order)
            Container(
                width: double.infinity,
                margin: const EdgeInsets.only(bottom: 12),
                padding: const EdgeInsets.all(18),
                decoration: BoxDecoration(
                    color: AccountTheme.surface,
                    borderRadius: BorderRadius.circular(16),
                    border: Border.all(color: AccountTheme.border)),
                child: Material(type: MaterialType.transparency, child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                  Text(installmentLabel(r, i),
                      style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w700)),
                  const SizedBox(height: 8),
                  SelectableText(tradeMoney(tradeRows(i['allocations'])
                      .fold(0, (a, v) => a + (v['amount_minor'] as int))),
                      style: const TextStyle(fontSize: 24, fontWeight: FontWeight.w700,
                          color: AccountTheme.accent)),
                  const SizedBox(height: 8),
                  ExpansionTile(
                      tilePadding: EdgeInsets.zero,
                      title: const Text('核对本节点分项金额'),
                      children: [
                        for (final a in tradeRows(i['allocations']))
                          Padding(
                              padding: const EdgeInsets.symmetric(vertical: 8),
                              child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                                Text('分配 · ${a['line_id']}',
                                    style: const TextStyle(color: AccountTheme.muted)),
                                const SizedBox(height: 4),
                                SelectableText(tradeMoney(a['amount_minor'])),
                              ])),
                      ]),
                  if (i['trigger'] != 'ORDER_ACCEPTED')
                    appNotice('这笔款项须满足原订单对应的具体版本确认条件；订单页会重新核对制作进度。'),
                ])))
          else ...[
          tradeFact(
              installmentLabel(r, i),
              tradeMoney(tradeRows(i['allocations'])
                  .fold(0, (a, v) => a + (v['amount_minor'] as int)))),
          ExpansionTile(
              title: Text('${installmentLabel(r, i)} · 分项金额'),
              children: [
                for (final a in tradeRows(i['allocations']))
                  tradeFact(
                      '分配 · ${a['line_id']}', tradeMoney(a['amount_minor'])),
              ]),
          if (i['trigger'] != 'ORDER_ACCEPTED')
            appNotice('这笔款项须满足原订单对应的具体版本确认条件；订单页会重新核对制作进度。'),
          const Divider(),
        ]
      ]),
      tradeSection('原约定与审核', [
        tradeFact('有效至', tradeDate(d['expires_at'])),
        tradeFact('付款窗口', '${d['payment_window_minutes']} 分钟'),
        tradeFact('渠道', tradeChannel(d['channel'])),
        tradeFact('规则编号', d['rule_id']),
        if (d['review'] != null) tradeFact('独立审核理由', d['review']['reason'])
      ]),
      if (d['customization_finance'] != null)
        tradeSection('固定定制财务约定', [
          tradeFact('约定模式', '平台自营定制'),
          tradeFact('平台签约主体',
              shortSupplyId(d['customization_finance']['platform_party_id'])),
          tradeFact('财务条款版本', d['customization_finance']['rules']['version']),
          tradeFact('结算时间',
              tradeDate(d['customization_finance']['rules']['settlement_at'])),
          tradeFact('释放款项条件', '交付确认后，仍须满足财务核验条件'),
          ContractText(value: d['customization_finance']['rules']['terms']),
          ExpansionTile(title: const Text('查看全部固定分配、扣费与规则原文'), children: [
            ContractText(
                value: d['customization_finance'],
                fieldLabels: tradeContractLabels),
          ]),
          appNotice('这里是报价时保存的约定。未收款不产生到账；账面应付、可打款和已到账分别核对。'),
        ]),
      if (!order)
        _tradeReadPanel('确认前请核对', [
          const Text('按本版对象、用途、期限、付款节点与完整约定确认。后续改价不会覆盖本次原约定；确认报价不等于完成付款或签署。',
              style: TextStyle(fontSize: 14, height: 1.6)),
          const SizedBox(height: 8),
          const Text('提交前仍会打开原确认说明；结果未知时恢复原请求，不重复确认。',
              style: TextStyle(fontSize: 12, color: AccountTheme.muted)),
        ]),
    ];
  }

  List<Widget> orderView(TradeRecord r) {
    final f = r.data['financial'];
    final fullyCovered = r.quote['discount']?['coverage'] == 'FULL' &&
        r.quote['total_minor'] == 0;
    return [
      Container(
          width: double.infinity,
          margin: const EdgeInsets.only(bottom: 20),
          padding: const EdgeInsets.all(24),
          decoration: BoxDecoration(
              color: AccountTheme.surface,
              borderRadius: BorderRadius.circular(20),
              border: Border.all(color: AccountTheme.border)),
          child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            const Text('原订单当前状态',
                style: TextStyle(fontSize: 12, color: AccountTheme.muted)),
            const SizedBox(height: 10),
            Semantics(header: true,
                child: Text(r.displayStatus,
                    style: const TextStyle(fontSize: 24,
                        fontWeight: FontWeight.w700, color: AccountTheme.text))),
            const SizedBox(height: 14),
            Text(r.quote['commerce']?['mode']=='EXTERNAL_CONTRACT'
                ? '按合同直接向约定的收款方付款。平台仅核验凭证，不代收款项。制作与验收进度请查看原项目。'
                : fullyCovered
                ? '本单由制作权益全额抵扣，应付现金为0，无需支付首款、中款或尾款。权益在开工时核销，制作进度与交付仍按原约定确认。'
                : r.quote['stock_video'] != null
                    ? '付款核实后查看本单内容、原购买许可与售后。'
                    : r.quote['audition'] != null
                        ? '按本单接单与核实收款状态办理预约、材料和售后。'
                        : '款项收齐不等于制作完成。按当前具体版本审阅、验收与核对交付条件。',
                style: const TextStyle(fontSize: 14, height: 1.6,
                    color: AccountTheme.text)),
            const SizedBox(height: 16),
            const Divider(color: AccountTheme.border),
            tradeReference('原订单编号', r.id),
          ])),
      _tradeSubjectCard(r.title, '原单版本 ${r.version} · ${tradeMoney(r.amount)}'),
      if (r.isBuyer(api.owner()) &&
          (r.quote['commerce'] == null || r.quote['commerce']['funding'] == 'DIRECT'))
        tradeButton(
            '按本订单申请开票',
            locked
                ? null
                : () =>
                    Navigator.pushNamed(context, '/invoices?orderId=${r.id}'),
            outline: true),
      if (r.quote['stock_video'] != null)
        tradeButton(
            '查看已购视频与许可',
            locked
                ? null
                : () => Navigator.pushNamed(
                    context, '/stock/purchase?orderId=${r.id}'),
            outline: true),
      if (r.quote['audition'] != null)
        tradeButton(
            '查看试镜预约与材料',
            locked
                ? null
                : () => Navigator.pushNamed(context,
                    '/auditions/booking?bookingId=${r.quote['audition']['booking_id']}'),
            outline: true),
      if (r.quote['artist_service'] != null)
        tradeSection(
            '对应的真人与服务', tradeArtistFacts(tradeMap(r.quote['artist_service']))),
      if (r.quote['customization'] != null ||
          r.quote['customization_copyright'] != null)
        CopyrightFacts(
            snapshot: r.quote['customization_copyright'] is Map
                ? tradeMap(r.quote['customization_copyright'])
                : null),
      if (r.quote['customization'] != null && r.quote['commerce']?['mode']!='EXTERNAL_CONTRACT')
        appNotice(tradeCustomizationRulesReady(r)
            ? fullyCovered
                ? '原故事、报价与合同已固定。按原单预览、确认和验收；本单现金应付为0，生成订单不代表已开工、已交付或已签署。'
                : '原故事、报价与合同已固定。先核对首款，再按原单预览、确认和后续付款节点办理；生成订单不代表已付款或签署。'
            : '这笔历史定制订单未保存完整付款和交付条款。请由平台核对原约定，不会自动补用新单规则。'),
      if (r.quote['marketplace_finance'] != null)
        marketplaceFacts(r.quote['marketplace_finance']),
      if (r.quote['commercial'] != null)
        tradeSection('关联商业约定', [
          tradeReference('接单约定编号', r.quote['commercial']['offer_id']),
          gigCommissionFacts(gigMap(r.quote['commercial']['commission']),
              marketplace: r.quote['commercial']['marketplace_terms']),
          tradeButton(
              '进入本单专属会话',
              locked
                  ? null
                  : () => Navigator.pushNamed(
                      context, '/gigs/conversation?orderId=${r.id}'),
              outline: true),
          tradeButton(
              '查看商业接单约定',
              locked
                  ? null
                  : () => Navigator.pushNamed(context,
                      '/gigs/record?recordId=${r.quote['commercial']['offer_id']}'),
              outline: true),
          if (r.quote['commerce'] == null) tradeButton(
              '查看佣金核算',
              locked
                  ? null
                  : () => Navigator.pushNamed(
                      context, '/gigs/records?kind=COMMISSION'),
              outline: true)
        ]),
      if (tradeRows(r.quote['lines'])
          .any((l) => l['line_kind'] == 'PRODUCTION'))
        tradeSection('制作进度', [
          if (productionNotice != null) appNotice(productionNotice!),
          if (projects.isEmpty) appNotice('尚无可读取的关联制作项目。开工由商家按原订单与审核依据办理。'),
          for (final p in projects) ...[
            tradeFact('制作项目', shortSupplyId(p.id)),
            if (fulfillments[p.id] != null)
              tradeFact('实际履约进度', fulfillmentStates[fulfillments[p.id]!.state]),
            tradeButton(
                '查看原项目进度与售后',
                locked
                    ? null
                    : () => Navigator.pushNamed(context,
                                '/production/project?projectId=${p.id}')
                            .then((_) {
                          if (mounted) load();
                        }),
                outline: true),
            for (final stage in productionStages.keys) ...[
              tradeFact(
                  productionStages[stage]!,
                  p.data['current'][stage] == null
                      ? '未开始'
                      : p.data['current'][stage] == p.data['accepted'][stage]
                          ? '当前版本已确认'
                          : '当前版本待审阅'),
              if (p.data['current'][stage] != null)
                tradeButton(
                    '查看当前${productionStages[stage]}',
                    locked
                        ? null
                        : () => Navigator.pushNamed(context,
                                    '/production/version?versionId=${p.data['current'][stage]}')
                                .then((_) {
                              if (mounted) load();
                            }))
            ]
          ],
          tradeButton(
              '查看关联制作项目',
              locked
                  ? null
                  : () => Navigator.pushNamed(
                              context, '/production?orderId=${r.id}')
                          .then((_) {
                        if (mounted) load();
                      }),
              outline: true)
        ]),
      if(r.quote['commerce']?['mode']=='EXTERNAL_CONTRACT') externalDocuments(r),
      tradeSection('订单金额与来源', [
        if(r.raw['accounting'] case final Map account)...[
          tradeFact('平台渠道净收款',tradeMoney(account['channel_net_minor'])),
          tradeFact('自营预付款已消费',tradeMoney(account['prepaid_consumed_minor'])),
          tradeFact('外部已核验金额',tradeMoney(account['external_verified_minor'])),
          if(account['mode']=='HISTORICAL')tradeFact('历史净额',tradeMoney(account['legacy_net_minor'])),
        ],
        if(r.quote['commerce']==null)
        tradeButton(
            '查看本订单结算约定',
            locked
                ? null
                : () =>
                    Navigator.pushNamed(context, '/finance?sourceId=${r.id}')
                        .then((_) {
                      if (mounted) load();
                    }),
            outline: true),
        tradeFact('合同总额', tradeMoney(r.amount)),
        const Divider(),
        tradeFact('订单已核销金额（含余额）', tradeMoney(f['received_minor']), accent: true),
        const Divider(),
        tradeFact('订单记账退款', tradeMoney(f['refunded_minor'])),
        tradeFact('订单记账净额', tradeMoney(f['net_minor'])),
        appNotice('测试渠道的记账不代表真实资金到账；请核对原付款和退款记录的渠道、环境及回执。')
      ]),
      tradeSection('合同与许可', [
        tradeButton(
            '查看原合同内容', locked ? null : () => open(r.id, section: 'contract')),
        appNotice('合同内容已保存，签署状态以实际签署材料为准。付款不代替签约、身份和权属核验。'),
        if (r.quote['license_reservation_id'] != null)
          tradeButton(
              '查看关联许可',
              locked
                  ? null
                  : () => Navigator.pushNamed(context,
                      '/licensing/record?recordId=${r.quote['license_reservation_id']}'),
              outline: true)
      ]),
      ...quoteView(r, order: true),
      if (canCollect(r) && tradeCustomizationRulesReady(r) &&
          r.isBuyer(api.owner()) &&
          ['OPEN', 'PARTIALLY_PAID'].contains(r.status))
        tradeSection('办理付款记录', [
          appNotice(const bool.fromEnvironment('CLIENT_TEST_ONLY')
              ? '本测试版本使用模拟支付。选择结果后由服务器核对本笔订单，不会扣款。'
              : '当前客户端不能发起实际支付。可以建立并核对原付款记录，真实结果以服务器核对为准。未开通渠道将返回暂不可用。'),
          for (final i in tradeInstallments(r.quote)) ...[
            Text(installmentLabel(r, i),
                style:
                    const TextStyle(fontSize: 16, fontWeight: FontWeight.w600)),
            const SizedBox(height: 8),
            if (installmentPayment(i) != null)
              tradeButton('查看该节点原付款',
                  locked ? null : () => open(installmentPayment(i)!.id),
                  outline: true)
            else
              tradeButton(
                  i['trigger'] == 'ORDER_ACCEPTED'
                      ? '建立付款记录'
                      : installmentReady(r, i['trigger'])
                          ? '建立验收节点付款记录'
                          : '等待当前版本验收',
                  locked || !installmentReady(r, i['trigger'])
                      ? null
                      : () => createInstallmentPayment(r, i)),
            KeyedSubtree(
                key: ValueKey('trade-cashier-entry-${i['key']}'),
                child: tradeButton(
                    '进入收银台',
                    locked
                        ? null
                        : () => open(r.id,
                            section: 'cashier', installmentKey: i['key']),
                    outline: true)),
          ],
        ]),
      tradeSection('订单留言', [
        operationCommentLink(context, 'TRADE', r.id, '订单留言',
            enabled: !locked, returned: load)
      ]),
      tradeSection('原付款与售后退款', [
        if (payments.isEmpty) supplyNote('尚无付款记录。'),
        for (final p in payments)
          ListTile(
              contentPadding: EdgeInsets.zero,
              title: Text('${p.data['title']} · ${tradeMoney(p.amount)}'),
              subtitle: Text(tradeStatuses[p.status]!),
              trailing: const Icon(Icons.chevron_right),
              onTap: locked ? null : () => open(p.id)),
        for (final x in refunds)
          ListTile(
              contentPadding: EdgeInsets.zero,
              title: Text('退款 ${tradeMoney(x.amount)}'),
              subtitle: Text(tradeStatuses[x.status]!),
              trailing: const Icon(Icons.chevron_right),
              onTap: locked ? null : () => open(x.id)),
      ]),
      if (projects.isEmpty &&
          r.isBuyer(api.owner()) &&
          ['OPEN', 'REWARD_FUNDED'].contains(r.status) &&
          f['received_minor'] == 0 &&
          !contractFacts(r).any((fact) => fact['status'] != 'REJECTED') &&
          !payments.any((p) => [
                'CREATED',
                'SUBMITTING',
                'PENDING',
                'UNKNOWN',
                'REVIEW_REQUIRED'
              ].contains(p.status)))
        tradeButton(r.status == 'REWARD_FUNDED' ? '取消订单并释放制作权益' : '取消未付款订单',
            locked ? null : cancel,
            outline: true),
      if (r.data['cancel_reason'] != null)
        tradeSection('取消理由', [ContractText(value: r.data['cancel_reason'])]),
    ];
  }

  bool installmentReady(TradeRecord order, String trigger) {
    if (!tradeCustomizationRulesReady(order)) return false;
    if (fulfillments.values.any((f) => !f.active)) return false;
    if (projects
        .where(fulfillmentProject)
        .any((p) => fulfillments[p.id] == null)) {
      return false;
    }
    if (trigger == 'ORDER_ACCEPTED') return true;
    final stage = {
      'SAMPLE_ACCEPTED': 'SAMPLE',
      'FINAL_ACCEPTED': 'FINAL',
      'CUSTOMIZATION_SCRIPT_CONFIRMED': 'SCRIPT',
      'CUSTOMIZATION_INTERIM_CONFIRMED': 'SAMPLE'
    }[trigger];
    final lines = tradeRows(order.quote['lines'])
        .where((l) => l['line_kind'] == 'PRODUCTION')
        .toList();
    return stage != null &&
        lines.isNotEmpty &&
        lines.every((line) => projects.any((p) =>
            p.data['line_id'] == line['line_id'] &&
            ['IN_PROGRESS', 'ACCEPTED'].contains(p.status) &&
            (trigger == 'CUSTOMIZATION_INTERIM_CONFIRMED' &&
                    fulfillments[p.id]?.terms['preview_payment_order'] ==
                        'INTERIM_BEFORE_PREVIEW'
                ? p.data['current']['SAMPLE'] != null &&
                    p.data['current']['SCRIPT'] != null &&
                    p.data['accepted']['SCRIPT'] == p.data['current']['SCRIPT']
                : p.data['current'][stage] != null &&
                    p.data['accepted'][stage] == p.data['current'][stage])));
  }

  String installmentLabel(TradeRecord order, Map<String, dynamic> installment) {
    final participation = order.quote['participation'];
    if (participation is Map) {
      final terms = tradeMap(participation['terms']);
      for (final step in tradeRows(terms['installments'])) {
        final milestone = step['milestone'];
        if (step['key'] == installment['key'] &&
            milestone is String &&
            milestone.isNotEmpty) {
          return milestone;
        }
      }
    }
    return tradeTriggers[installment['trigger']]!;
  }

  Map<String, dynamic>? cashierInstallment(TradeRecord order) {
    for (final installment in tradeInstallments(order.quote)) {
      if (installment['key'] == widget.installmentKey) return installment;
    }
    return null;
  }

  List<Widget> cashierView(TradeRecord order) {

    final installment = cashierInstallment(order);
    if (installment == null) {
      return [supplyNote('该付款节点不在原订单计划中，请返回原订单核对。', error: true)];
    }
    final original = installmentPayment(installment);
    final financial = order.data['financial'];
    final payable = ['OPEN', 'PARTIALLY_PAID'].contains(order.status);
    final ready = canCollect(order) && installmentReady(order, installment['trigger']);
    final channel = order.quote['channel'];
    return [
      if (!canCollect(order)) appNotice('当前订单不可新增平台付款。'),
      tradeHeading(
          canCollect(order)
              ? '确认付款'
              : '${installmentLabel(order, installment)}核对',
          eyebrow: order.title,
          fontSize: 28),
      Container(
          width: double.infinity,
          padding: const EdgeInsets.all(16),
          margin: const EdgeInsets.only(bottom: 12),
          decoration: BoxDecoration(
              color: AccountTheme.surface,
              borderRadius: BorderRadius.circular(15),
              border: Border.all(color: AccountTheme.border)),
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            const Text('本次节点金额',
                style: TextStyle(fontSize: 14, color: AccountTheme.muted)),
            const SizedBox(height: 12),
            // Money must remain one readable number, even at 320dp/2x text.
            FittedBox(fit: BoxFit.scaleDown, alignment: Alignment.centerLeft,
                child: Text(tradeMoney(installmentAmount(installment)),
                    key: const Key('trade-cashier-amount'), maxLines: 1,
                    style: const TextStyle(fontSize: 32,
                        color: AccountTheme.accent, fontWeight: FontWeight.w700))),
            const SizedBox(height: 12),
            Text(installmentLabel(order, installment),
                style: const TextStyle(fontSize: 14, color: AccountTheme.muted)),
          ])),
      _tradeReadPanel('对应原订单', [
        Text(order.title,
            style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w700)),
        tradeReference('订单编号', order.id),
        tradeFact('合同现金总额', tradeMoney(order.amount)),
        tradeFact('当前订单记账收款', tradeMoney(financial['received_minor'])),
        tradeFact('当前订单记账退款', tradeMoney(financial['refunded_minor'])),
        tradeFact('当前订单记账净额', tradeMoney(financial['net_minor'])),
        appNotice('测试渠道的记账不代表真实资金到账；请核对原付款和退款记录的渠道、环境及回执。'),
        tradeFact('合同服务方', shortSupplyId(order.merchant)),
        tradeButton(
            '查看原合同', locked ? null : () => open(order.id, section: 'contract'),
            outline: true),
      ]),
      Container(
          decoration: BoxDecoration(
              color: AccountTheme.selectedSurface,
              borderRadius: BorderRadius.circular(16),
              border: Border.all(color: AccountTheme.accent)),
          padding: const EdgeInsets.all(16),
          child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
            const Icon(Icons.check, color: AccountTheme.accent),
            const SizedBox(width: 12),
            Expanded(
                child: Text('${channel=='CUSTODY' && order.quote['commerce']==null?'资金托管账户':tradeChannel(channel)} · 原订单已固定',
                    style: const TextStyle(
                        color: AccountTheme.accent,
                        fontSize: 18,
                        fontWeight: FontWeight.w700))),
          ])),
      const SizedBox(height: 8),
      if (channel == 'CUSTODY' && isolatedCustodyCheckout && canCollect(order))
        appNotice('使用隔离测试余额，结果记入本机测试账本。付款失败会释放预留金额。')
      else if(channel=='CUSTODY')
        appNotice('托管消费余额尚未接通，当前不能用于支付。账面余额不代表可支付金额；本页不会切换原订单渠道。'),
      if (original != null)
        tradeSection('本节点原付款', [
          tradeFact('付款编号', shortSupplyId(original.id)),
          tradeFact('原付款状态', tradeStatuses[original.status]),
          appNotice('本节点已有未关闭付款记录，请查看并核对原记录，不另建相同付款。'),
        ])
      else if (!payable)
        appNotice('当前订单不处于可建立付款记录的状态，请查看原订单与付款计划。')
      else if (!ready)
        appNotice('当前付款节点尚未确认可办理，请返回原订单核对当前版本与履约条件。'),
      _tradeReadPanel('建立记录后', [
        Text(
            const bool.fromEnvironment('CLIENT_TEST_ONLY')
                ? '这是模拟付款，不会真实扣款。核对金额并勾选确认后，可选择模拟成功、失败或暂未确认；每笔结果仍由服务器核对原订单。'
                : canLaunchStockAlipay(order)
                    ? (alipayTrialEnabled ? '这是实际付款。请核对金额与收款方，支付后返回原订单查询结果。' : '将打开支付宝沙箱，不会真实扣款。返回后可在原订单查看本次付款结果。')
                    : '建立付款记录不表示实际扣款或到账。当前客户端不能发起实际支付；每笔付款均保留原记录，结果以服务器核实为准。',
            style: TextStyle(height: 1.6, color: AccountTheme.muted)),
        const SizedBox(height: 12),
        appNotice('结果仍在处理或待核对时，保留本页并恢复原请求；不要重复建立付款或把预计金额记为已到账。'),
      ]),
      if (original == null && payable && order.isBuyer(api.owner()))
        CheckboxListTile(
            key: const Key('trade-cashier-confirm'),
            contentPadding: EdgeInsets.zero,
            controlAffinity: ListTileControlAffinity.leading,
            title: const Text('我已核对本次金额、合同服务方与对应付款节点'),
            value: cashierConfirmed,
            onChanged: locked || !ready || (channel == 'CUSTODY' && !isolatedCustodyCheckout)
                ? null
                : (value) => setState(() => cashierConfirmed = value ?? false)),
    ];
  }

  Widget cashierFooter(TradeRecord order) {
    final installment = cashierInstallment(order);
    final original =
        installment == null ? null : installmentPayment(installment);
    final canCreate = canCollect(order) && installment != null &&
        order.isBuyer(api.owner()) &&
        ['OPEN', 'PARTIALLY_PAID'].contains(order.status) &&
        (order.quote['channel'] != 'CUSTODY' || isolatedCustodyCheckout) &&
        installmentReady(order, installment['trigger']);
    final back = OutlinedButton(
        onPressed: locked ? null : () => open(order.id),
        child: const Text('查看付款计划'));
    final action = FilledButton(
              key: const Key('trade-cashier-action'),
              onPressed: locked
                  ? null
                  : original != null
                      ? () => open(original.id)
                      : canCreate && cashierConfirmed
                          ? () => createInstallmentPayment(order, installment)
                          : null,
              child: Text(original != null
                  ? '查看本节点原付款'
                  : order.quote['channel'] == 'CUSTODY' && !isolatedCustodyCheckout
                      ? '托管消费尚未接通'
                      : !canCollect(order) ? 'App 暂不可新增付款'
                      : canLaunchStockAlipay(order)
                          ? (alipayTrialEnabled ? '使用支付宝付款' : '使用支付宝沙箱付款')
                          : '建立本节点付款记录'));
    return LayoutBuilder(builder: (context, constraints) {
      if (constraints.maxWidth < 340 ||
          MediaQuery.textScalerOf(context).scale(14) > 20) {
        return Column(mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          back, const SizedBox(height: 8), action,
        ]);
      }
      return Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Expanded(flex: 2, child: back),
        const SizedBox(width: 10),
        Expanded(flex: 3, child: action),
      ]);
    });
  }

  List<Widget> contractView(TradeRecord r) {
    final c = r.data['contract'];
    return [
      tradeBanner(
          r.quote['commercial'] != null ? '非标商单 · 先核对签署前置' : '合同内容已保存，尚未签署',
          '这是本订单返回的合同快照，用于留存与核对。报价已确认不等于合同已签署，付款也不能代替签署。',
          icon: Icons.description_outlined),
      if (r.quote['commercial'] != null)
        tradeSection('本版本商业条件与分成', [
          tradeFact('原订单版本', r.version),
          tradeReference('接单约定编号', r.quote['commercial']['offer_id']),
          gigScopeFacts(gigMap(r.quote['commercial']['scope'])),
          gigCommissionFacts(gigMap(r.quote['commercial']['commission']),
              marketplace: r.quote['commercial']['marketplace_terms']),
          appNotice('按原约定核对身份、授权范围与签署材料。当前页面不能发起电子签署，也不把内容确认或材料留存记为已签署。'),
          tradeButton('帮助与反馈',
              locked ? null : () => Navigator.pushNamed(context, '/help'),
              outline: true),
        ]),
      if (r.quote['artist_service'] != null)
        tradeSection(
            '对应的真人与服务', tradeArtistFacts(tradeMap(r.quote['artist_service']))),
      tradeSection('合同信息', [
        tradeFact('合同编号', c['id']),
        tradeFact('买方', r.buyer),
        tradeFact('服务方', r.merchant),
        tradeFact('保存时间', tradeDate(c['created_at']))
      ]),
      tradeSection('已成交报价与付款节点', [
        appNotice('价格、交付规格、修改与退款约定以保存内容为准。'),
        for (final line in r.lines) ...[
          tradeFact(line['title'], tradeMoney(line['total_minor']),
              accent: true),
          tradeFact('数量 / 单价',
              '${line['quantity']} × ${tradeMoney(line['unit_minor'])}'),
        ],
        const Divider(),
        tradeFact('本单现金金额', tradeMoney(r.amount), accent: true),
        if (tradeInstallments(r.quote).isEmpty)
          appNotice('全额制作权益，无现金收款；按开工核销约定执行。'),
        for (final installment in tradeInstallments(r.quote))
          tradeFact(
              installmentLabel(r, installment),
              tradeMoney(tradeRows(installment['allocations'])
                  .fold(0, (sum, row) => sum + (row['amount_minor'] as int)))),
      ]),
      tradeSection('规格 / 交付 / 修改 / 退款条款', [
        for (final line in r.lines) ...[
          tradeFact('服务', line['title']),
          tradeFact('档位 / 版本',
              tradeSpecificationTitle(tradeMap(line['specification']))),
          ...tradeSpecificationFacts(tradeMap(line['specification'])),
          if (line['specification']['deliverables'] is List)
            tradeFact('交付内容',
                (line['specification']['deliverables'] as List).join('、')),
          const Divider(),
        ],
        appNotice('具体责任与退款条件请展开完整保存合同核对。'),
      ]),
      tradeSection('采用规则与版本', [
        for (final rule in c['rule_contents'])
          tradeFact('规则 / 版本', '${rule['rule_key']} / ${rule['version']}'),
      ]),
      Container(
          decoration: const BoxDecoration(
              border: Border(bottom: BorderSide(color: AccountTheme.border))),
          child: ExpansionTile(
            key: const Key('trade-contract-content'),
            tilePadding: EdgeInsets.zero,
            title: const Text('展开完整保存合同'),
            subtitle: const Text('查看全部原约定、规则和保存内容'),
            childrenPadding: const EdgeInsets.symmetric(vertical: 16),
            children: [
              ContractText(value: c, fieldLabels: tradeContractLabels)
            ],
          )),
    ];
  }

  List<Widget> paymentView(TradeRecord r) {
    final awaitingResult =
        ['SUBMITTING', 'PENDING', 'UNKNOWN', 'REVIEW_REQUIRED'].contains(r.status);
    return [
      if (awaitingResult)
        Container(
          margin: const EdgeInsets.only(bottom: 18),
          padding: const EdgeInsets.all(16),
          decoration: BoxDecoration(
              color: const Color(0xFF332E1B),
              border: Border.all(color: const Color(0xFFE5C66B))),
          child: const Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text('正在核对付款',
                    style: TextStyle(
                        color: Color(0xFFE5C66B),
                        fontSize: 18,
                        fontWeight: FontWeight.w700)),
                SizedBox(height: 8),
                Text('结果暂未确定。请保留原支付记录并查询原结果，不要再次支付。超时、按钮点击或渠道客户端返回都不能证明已到账。'),
              ]),
        ),
      tradeBanner(
          tradeStatuses[r.status]!,
          r.status == 'SUCCEEDED'
              ? r.data['environment'] == 'SANDBOX' &&
                      r.data['app_id'] == 'SIMULATED_ONLY' &&
                      r.data['merchant_id'] == 'SIMULATED_ONLY'
                  ? '服务器已核实模拟收款，没有真实资金；仍须另行办理制作、签署和许可。'
                  : r.data['environment'] == 'SANDBOX'
                      ? '服务器已核实测试环境的渠道回执，不代表真实资金到账；仍须另行办理制作、签署和许可。'
                      : '服务器已核实真实收款，仍须另行办理制作、签署和许可。'
              : (alipaySandboxEnabled || alipayTrialEnabled) &&
                      r.data['provider'] == 'ALIPAY'
                  ? '请查询原付款，不重复发起。支付宝界面的返回不代表到账。'
                  : '请先核对这笔付款，不要重复支付。客户端不能发起实际支付。',
          icon: Icons.receipt_long_outlined),
      _tradeReadPanel(r.status == 'SUCCEEDED' ? '本次已核实金额' : '本次原付款申请金额', [
        FittedBox(
            fit: BoxFit.scaleDown,
            alignment: Alignment.centerLeft,
            child: Text(tradeMoney(r.amount),
                maxLines: 1,
                style: const TextStyle(
                    fontSize: 32,
                    fontWeight: FontWeight.w700,
                    color: AccountTheme.text))),
        const Divider(),
        if (r.orderId != null)
          tradeReference('原订单', r.orderId!)
        else
          tradeFact('原订单', null),
        tradeFact('付款节点', paymentStage ?? '原合同节点待核对'),
        tradeReference('付款编号', r.id),
      ]),
      _tradeReadPanel('原付款渠道与环境', [
        tradeFact('渠道', tradeChannel(r.data['provider'])),
        tradeFact('环境', r.data['environment'] == 'SANDBOX' ? '测试环境' : '正式环境')
      ]),
      _tradeSubjectCard(r.title, '对应原付款记录 · ${shortSupplyId(r.id)}'),
      _tradeReadPanel('原付款凭据', [
        tradeReference('原付款编号', r.id),
        tradeFact('节点标识', r.data['installment_key']),
        if (r.data['transaction_id'] is String &&
            (r.data['transaction_id'] as String).trim().isNotEmpty)
          tradeReference('渠道交易编号', r.data['transaction_id'] as String),
        const Text('此处为原记录字段，不是已开具的发票或可下载凭证。成功状态、渠道环境与许可条件仍分别核对。',
            style: TextStyle(
                fontSize: 12, color: AccountTheme.muted, height: 1.6)),
      ]),
      _tradeReadPanel('接下来', [
        Text(
            r.status == 'SUCCEEDED'
                ? '返回原订单核对当前履约、签署和许可，不把付款成功当成所有办理步骤完成。'
                : '先核对原付款结果。未知或待核对时不要重复支付，后续以原订单与服务器结果为准。',
            style: const TextStyle(fontSize: 14, height: 1.6)),
      ]),
      if (r.data['provider'] == 'APPLE')
        tradeSection('核对 Apple 交易', [
          appNotice('请填写这笔真实付款的 Apple 交易编号；没有交易编号时请等待，不填写示例编号。'),
          TextField(
              controller: transaction,
              maxLength: 128,
              decoration: const InputDecoration(labelText: '真实 Apple 交易编号'))
        ]),
      if (r.isBuyer(api.owner()))
        tradeButton(
            awaitingResult ? '查询原付款结果' : '核对这笔付款',
            locked
                ? null
                : () => mutate(
                    '核对原付款记录',
                    '/api/v1/trade/payments/${r.id}/reconciliation',
                    () => api.reconcile(r,
                        transaction: transaction.text.trim()))),
      if ((alipaySandboxEnabled || alipayTrialEnabled) && r.orderId != null)
        tradeButton('返回原订单', locked ? null : () => open(r.orderId!),
            outline: true),
      if (r.refundable)
        tradeButton(
            '申请逐项退款',
            locked
                ? null
                : () async {
                    await Navigator.pushNamed(
                        context, '/trade/refund?paymentId=${r.id}');
                    if (mounted) load();
                  },
            outline: true),
      if (r.status == 'CLOSED')
        appNotice('原付款记录已关闭，但关闭状态本身不等于已证实未扣款。请回原订单核对金额和全部付款记录，勿据此重复支付。'),
      if (awaitingResult || r.status == 'CLOSED')
        tradeButton('帮助与反馈',
            locked ? null : () => Navigator.pushNamed(context, '/help'),
            outline: true),
    ];
  }
  List<Widget> refundChannelFacts(TradeRecord r) {
    final proof = r.data['proof'];
    final matched = proof is Map &&
        r.status == 'SUCCEEDED' &&
        proof['status'] == 'SUCCEEDED' &&
        proof['refund_id'] == r.id &&
        proof['payment_id'] == r.data['payment_id'] &&
        proof['amount_minor'] == r.amount &&
        proof['currency'] == r.data['currency'] &&
        proof['provider'] == r.data['provider'] &&
        proof['environment'] == r.data['environment'];
    return [
      tradeSection('退款渠道与回执摘要', [
        tradeFact('原退款渠道', tradeChannel(r.data['provider'])),
        tradeFact('渠道环境',
            r.data['environment'] == 'SANDBOX' ? '测试环境' : '正式环境'),
        if (r.data['environment'] == 'SANDBOX')
          appNotice('此笔为测试渠道记录，成功状态不代表真实资金到账。'),
        if (matched) ...[
          appNotice('服务器已核对渠道成功回执；摘要与当前退款编号、原付款及金额一致。'),
          tradeReference('回执对应退款编号', r.id),
          tradeReference('回执对应原付款编号', r.data['payment_id'] as String),
          tradeFact('回执退款金额', tradeMoney(r.amount)),
          tradeFact('回执币种', r.data['currency']),
        ] else if (proof != null)
          appNotice('当前回执摘要无法与本笔成功退款完整核对，请保留原记录并联系平台核查；此处不据摘要判定到账。')
        else
          appNotice('当前记录未提供可核对的渠道成功回执摘要。'),
        const Text('当前接口未提供渠道终态发生时间或到账时间；不以记录更新时间或业务汇总同步时间代替。此处仅为结构化回执摘要，不是可下载的银行凭证或发票。'),
      ]),
    ];
  }

  List<Widget> refundView(TradeRecord r) => [
        tradeBanner(
            tradeStatuses[r.status]!,
            r.status == 'AWAITING_APPLE_REQUEST'
                ? '等待用户通过 Apple 官方退款流程提交申请。本客户端尚未接入 StoreKit 退款，当前状态不表示已退款。'
                : r.status == 'SUCCEEDED'
                    ? '服务器已核实退款；后续许可使用仍需核对退款影响。'
                    : '申请、批准和执行均不代表已实际退款，最终以服务器核对为准。',
            icon: Icons.receipt_long_outlined),
        tradeSection('退款申请', [
          tradeReference('退款编号', r.id),
          tradeReference('原付款', r.data['payment_id'] as String),
          tradeFact('金额', tradeMoney(r.amount), accent: true),
          for (final a in tradeRows(r.data['allocations']))
            tradeFact('明细 ${tradePaymentLineLabels[a['line_id']] ?? a['line_id']}',
                tradeMoney(a['amount_minor'])),
          tradeFact('原因', r.data['reason'])
        ]),
        ...refundChannelFacts(r),
        tradeSection('独立审核', [
          tradeFact(
              '审核结论',
              r.data['review'] == null
                  ? '等待审核'
                  : tradeStatuses[r.data['review']['decision']]),
          if (r.data['review'] != null)
            tradeFact('审核理由', r.data['review']['reason']),
          appNotice('审核与执行由独立人员在网页办理。')
        ]),
        if ([
          'SUBMITTING',
          'PENDING',
          'UNKNOWN',
          'AWAITING_APPLE_REQUEST',
          'SUCCEEDED'
        ].contains(r.status))
          tradeButton(
              '核对这笔退款',
              locked
                  ? null
                  : () => mutate(
                      '核对原退款记录',
                      '/api/v1/trade/refunds/${r.id}/reconciliation',
                      () => api.reconcile(r))),
        tradeButton('查看原付款', locked ? null : () => open(r.data['payment_id']),
            outline: true),
        if (r.orderId != null)
          tradeButton('返回订单', locked ? null : () => open(r.orderId!),
              outline: true),
      ];
  List<Widget> legacyView(TradeRecord r) => [
        tradeBanner(tradeStatuses[r.status]!, '历史材料仅用于保留与核对，不追认为支付渠道已确认到账。',
            icon: Icons.history),
        tradeSection('历史原始依据', [
          tradeFact('来源系统', r.data['source_system']),
          tradeFact('原订单编号', r.data['source_order_id']),
          for (final l in tradeRows(r.data['original_lines'])) ...[
            tradeFact(l['line_id'], tradeMoney(l['amount_minor'])),
            tradeFact(
                '原报告状态',
                {
                  'REPORTED_PAID': '原报告已付款',
                  'REPORTED_UNPAID': '原报告未付款',
                  'UNKNOWN': '原报告状态未知'
                }[l['reported_status']]),
            const Divider(),
          ]
        ]),
        tradeSection('原条款', [ContractText(value: r.data['original_terms'])]),
        tradeSection('历史材料审核', [
          tradeFact('附件编号', r.data['evidence_asset_id']),
          appNotice('私有附件仅供独立审核人员在网页按权限下载。'),
          if (r.data['review'] != null)
            tradeFact('审核理由', r.data['review']['reason'])
        ]),
      ];
  @override
  Widget build(BuildContext context) {
    final r = record;
    final cashier = widget.section == 'cashier';
    final linkedOrderId = r?.orderId ?? (r?.data['order_id'] as String?);
    return tradeScaffold(
        context,
        cashier
            ? '收银台'
            : widget.section == 'contract'
                ? '订单合同与原约定'
                : r == null
                    ? '交易详情'
                    : '${tradeKinds[r.kind]}详情',
        [
          if (r != null && !cashier)
            tradeHeading(
                widget.section == 'contract'
                    ? '这次约定的原文'
                    : switch (r.kind) {
                        'QUOTE' => '确认这份报价',
                        'ORDER' => r.quote['audition'] != null ? '这次试镜' : r.title,
                        'PAYMENT' => r.status == 'SUCCEEDED'
                            ? r.data['environment'] == 'SANDBOX'
                                ? '测试付款已核实' : '付款已核实'
                            : r.status == 'CLOSED' ? '原付款已关闭'
                            : r.status == 'FAILED' ? '付款未成功' : '付款结果待核对',
                        'REFUND' => '售后与退款',
                        _ => '保留原来的约定',
                      },
                eyebrow: '${tradeKinds[r.kind]} / ${shortSupplyId(r.id)}', fontSize: 28),
          if (busy) const LinearProgressIndicator(),
          if (error != null) supplyNote(error!, error: true),
          if (error?.contains('个人月度限额') == true)
            tradeButton('查看个人月度限额',
                () => Navigator.pushNamed(context, '/wallet/limits'),
                outline: true),
          for (final op in widget.session.tradePending)
            tradeSection('操作结果待核实', [
              appNotice(op['path'] == '/api/v1/trade/refunds'
                  ? '退款申请结果待核对。请点击下方「恢复原请求核对」，不要重新申请退款。'
                  : _refundReconciliationPath.hasMatch(op['path'] as String)
                      ? '这笔退款的结果待核对。请恢复原退款请求，不要重新申请退款。'
                      : '请恢复原请求核对，不要修改原内容或重复建立付款。'),
              if (op['resultId'] != null) tradeFact('已知结果编号', op['resultId']),
              tradeButton(
                  '恢复原请求核对',
                  busy
                      ? null
                      : () => mutate(
                          '恢复核对', op['path'], () => api.retry(op['path']))),
            ]),
          if (r != null && cashier && r.kind != 'ORDER')
            supplyNote('收银台只对应原订单，请返回原记录核对。', error: true),
          if (r != null && (!cashier || r.kind == 'ORDER'))
            ...switch (r.kind) {
              'QUOTE' => quoteView(r),
              'ORDER' => cashier
                  ? cashierView(r)
                  : widget.section == 'contract'
                      ? contractView(r)
                      : orderView(r),
              'PAYMENT' => paymentView(r),
              'REFUND' => refundView(r),
              'LEGACY' => legacyView(r),
              _ => [supplyNote('服务规格由商家在网页管理。')]
            },
          tradeButton('重新读取当前记录', busy ? null : load, outline: true),
        ],
        locked: locked || couponPreview != null,
        lockedMessage: couponPreview != null
            ? '本次权益仍有预留，请先确认原报价或明确释放。'
            : '操作结果尚未确认，请先恢复原请求核对。',
        footer: cashier && r?.kind == 'ORDER'
            ? cashierFooter(r!)
            : r?.kind == 'PAYMENT' && linkedOrderId != null
                ? OutlinedButton(
                    onPressed: locked ? null : () => open(linkedOrderId),
                    child: const Text('返回原订单与业务'))
                : r?.kind == 'QUOTE' &&
                        r!.status == 'ACCEPTED' &&
                        linkedOrderId != null
                    ? FilledButton(
                        onPressed: locked ? null : () => open(linkedOrderId),
                        child: const Text('查看已形成订单'))
                    : r?.kind == 'QUOTE' &&
                            r!.status == 'APPROVED' &&
                            widget.customizationSourceCurrent != false &&
                            r.isBuyer(api.owner())
                        ? FilledButton(
                            onPressed: locked ||
                                    staleCoupon ||
                                    !DateTime.parse(r.data['expires_at'])
                                        .isAfter(DateTime.now())
                                ? null
                                : () => mutate(
                                        '确认本报价与原约定',
                                        '/api/v1/trade/quotes/${r.id}/acceptance',
                                        () => api.accept(r,
                                            rewardSelection: rewardSelection),
                                        facts: [
                                          tradeFact(
                                              '本单现金金额',
                                              tradeMoney(effectiveQuote(
                                                  r)['total_minor'])),
                                          if (rewardSelection != null)
                                            tradeFact(
                                                '权益抵扣',
                                                tradeMoney(effectiveQuote(
                                                        r)['discount']
                                                    ['discount_minor'])),
                                      if (r.data['artist_service'] != null)
                                        ...tradeArtistFacts(
                                            tradeMap(r.data['artist_service'])),
                                      const Text('确认后保存合同内容，尚未签署；付款和许可另行办理。')
                                    ]),
                        child: const Text('确认报价形成订单'))
                    : null);
  }
}

// APP-31-01; a new form reads the original payment and all existing refund reservations.
class TradeRefundPage extends StatelessWidget {
  const TradeRefundPage({super.key, required this.paymentId});
  final String paymentId;
  @override
  Widget build(BuildContext context) => TradeGate(
      returnRoute: '/trade/refund?paymentId=$paymentId',
      builder: (s) => TradeRefundForm(session: s, paymentId: paymentId));
}

Widget marketplaceFacts(dynamic value) {
  final d = tradeMap(value), a = tradeMap(d['allocation']);
  return tradeSection('本单保存的分配约定', [
    tradeFact('计费基数', '已收减已退后的净额'),
    tradeFact('平台费用', gigPercent(a['platform_bps'])),
    tradeFact('机构占供给收益', gigPercent(a['mcn_supply_bps'])),
    tradeFact('保存时间', tradeDate(d['captured_at'])),
    appNotice('采用本单保存的规则与关系。解绑不改旧订单；实际收款、退款与计提分别核对，计算记录不表示银行到账。')
  ]);
}
