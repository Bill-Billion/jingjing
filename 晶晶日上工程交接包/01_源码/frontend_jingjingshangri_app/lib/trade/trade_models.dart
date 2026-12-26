import '../contracts/marketplace_allocation.dart';
import '../rights/rights_models.dart';
import '../account/account_api.dart';
import '../contracts/contract_api.dart';
import '../gigs/gig_models.dart' show gigCommercial, GigRecord;
import '../finance/finance_models.dart' show financeRules;

const tradeKinds = {
  'ORDER': '订单',
  'QUOTE': '报价',
  'LEGACY': '旧记录',
  'PAYMENT': '付款',
  'REFUND': '退款',
  'SPEC': '服务规格'
};

// Display labels only; original line identifiers remain unchanged in requests.
const tradePaymentLineLabels = {'stock': '现货影片', 'production': '制作费用'};

/// Labels apply only to transaction snapshots. Arbitrary business-defined
/// fields still display verbatim, and values are never rewritten.
const tradeContractLabels = {
  'format_version': '内容格式版本',
  'id': '编号',
  'contract_version_id': '合同版本编号',
  'party_ids': '合同主体编号',
  'created_at': '保存时间',
  'rule_contents': '采用规则内容',
  'commitments': '保存的原约定',
  'object_version': '记录版本',
  'current_status': '保存状态',
  'signing_method': '签署方式',
  'content_sha256': '保存内容指纹',
  'quote_id': '原报价编号',
  'quote_sha256': '原报价指纹',
  'quote': '成交报价',
  'lines': '报价明细',
  'title': '服务名称',
  'provider_party_id': '服务提供方编号',
  'line_kind': '服务类别',
  'unit_minor': '单价（人民币分）',
  'currency': '币种',
  'specification': '服务规格',
  'version': '约定版本',
  'service_tier': '服务档位',
  'sample_seconds': '样片时长（秒）',
  'final_seconds': '成片时长（秒）',
  'revision_limit': '修改次数',
  'deliverables': '交付内容',
  'terms': '完整条款',
  'review': '独立审核',
  'decision': '审核结论',
  'reason': '审核理由',
  'account_id': '审核账号编号',
  'line_id': '明细编号',
  'spec_id': '服务规格编号',
  'spec_version': '规格记录版本',
  'quantity': '数量',
  'total_minor': '总金额（人民币分）',
  'installments': '付款节点',
  'key': '节点编号',
  'trigger': '付款条件',
  'allocations': '分项金额',
  'amount_minor': '金额（人民币分）',
  'apple_product_id': 'Apple 商品编号',
  'channel': '付款渠道',
  'transaction_model': '交易模式',
  'rule_id': '采用规则编号',
  'rule_key': '规则名称',
  'expires_at': '有效截止时间',
  'payment_window_minutes': '付款窗口（分钟）',
  'license_reservation_id': '关联许可预留编号',
  'order_id': '订单编号',
  'commercial': '原商业约定',
  'ranking_opt_in': '明确选择公开入榜',
  'offer_id': '接单约定编号',
  'offer_sha256': '接单约定指纹',
  'gig_id': '商业需求编号',
  'scope': '用途范围',
  'purpose': '用途',
  'territory': '地区',
  'valid_until': '有效截止',
  'valid_from': '开始时间',
  'category': '商业类别',
  'commission': '佣金约定',
  'mcn_bps': 'MCN 分成（万分比）',
  'platform_bps': '平台费用（万分比）',
  'relation': '直接合作原约定',
  'mcn_party_id': 'MCN 主体编号',
  'sha256': '保存指纹',
  'avatar_id': '数字人编号',
  'consent_id': '本人同意编号',
  'artist_service': '原数字人服务请求',
  'service_id': '服务请求编号',
  'person_id': '真人档案编号',
  'service_sha256': '原服务内容指纹',
  'service': '数字人服务约定',
  'unit': '计费单位',
  'rule_version': '原服务规则版本',
  'source_ref': '规则来源',
  'retry_limit': '约定重试次数',
  'hosting_months': '托管月数',
  'halo_level': '认证等级',
  'failure_policy': '未交付退款约定',
  'price_minor': '服务金额（人民币分）',
  'customization': '原故事正式版本',
  'request_id': '故事需求编号',
  'submission_id': '正式提交编号',
  'customization_finance': '固定定制财务约定',
  'model': '约定模式',
  'V5_SELF_OPERATED': '平台自营定制',
  'platform_party_id': '平台签约主体编号',
  'rounding': '金额尾差约定',
  'rules': '固定财务条款',
  'rule_snapshot': '当时采用的规则原文',
  'settlement_at': '约定结算时间',
  'release_condition': '释放款项条件',
  'shares': '逐方收入约定',
  'deductions': '扣费约定',
  'party_id': '收款主体编号',
  'bps': '份额（万分比）',
  'role': '收款方角色',
  'effective_at': '规则生效时间',
  'content': '固定规则原文',
};
const tradeStatuses = {
  'IN_REVIEW': '独立审核中',
  'PUBLISHED': '已发布',
  'APPROVED': '审核已通过',
  'REJECTED': '审核未通过',
  'ACCEPTED': '已确认形成订单',
  'OPEN': '待付款',
  'PARTIALLY_PAID': '已收到部分款',
  'PAID': '约定款项已收齐',
  'REWARD_FUNDED': '制作权益已覆盖款项，待开工核销',
  'PARTIALLY_REFUNDED': '已核实部分退款',
  'REFUNDED': '已核实全部退款',
  'PAYMENT_REVIEW_REQUIRED': '收款异常待人工核对',
  'CANCELLED': '已取消',
  'CREATED': '付款记录已建立',
  'SUBMITTING': '正在提交或核实',
  'PENDING': '等待渠道结果',
  'UNKNOWN': '结果待核实',
  'CLOSED': '付款已关闭',
  'SUCCEEDED': '服务器已核实成功',
  'REVIEW_REQUIRED': '异常待人工核对',
  'REQUESTED': '退款申请待审核',
  'AWAITING_APPLE_REQUEST': '等待用户向 Apple 申请退款',
  'FAILED': '退款未成功',
  'NEEDS_REVIEW': '历史材料待审核',
  'VERIFIED_REFERENCE_ONLY': '历史材料已核对',
};
const tradeTriggers = {
  'ORDER_ACCEPTED': '确认订单后付款',
  'CUSTOMIZATION_SCRIPT_CONFIRMED': '脚本／图纸确认后付中款40%',
  'CUSTOMIZATION_INTERIM_CONFIRMED': '定制中间补款条件确认后付款',
  'SAMPLE_ACCEPTED': '样片验收后付款',
  'FINAL_ACCEPTED': '成片验收后付款'
};
const _statuses = {
  'SPEC': ['IN_REVIEW', 'PUBLISHED', 'REJECTED'],
  'QUOTE': ['IN_REVIEW', 'APPROVED', 'REJECTED', 'ACCEPTED'],
  'ORDER': [
    'OPEN',
    'REWARD_FUNDED',
    'PARTIALLY_PAID',
    'PAID',
    'PARTIALLY_REFUNDED',
    'REFUNDED',
    'PAYMENT_REVIEW_REQUIRED',
    'CANCELLED'
  ],
  'PAYMENT': [
    'CREATED',
    'SUBMITTING',
    'PENDING',
    'UNKNOWN',
    'CLOSED',
    'SUCCEEDED',
    'REFUNDED',
    'REVIEW_REQUIRED'
  ],
  'REFUND': [
    'REQUESTED',
    'APPROVED',
    'REJECTED',
    'SUBMITTING',
    'PENDING',
    'UNKNOWN',
    'AWAITING_APPLE_REQUEST',
    'SUCCEEDED',
    'FAILED'
  ],
  'LEGACY': ['NEEDS_REVIEW', 'VERIFIED_REFERENCE_ONLY', 'REJECTED'],
};
void tradeRequire(bool ok) {
  if (!ok) {
    throw const AccountError(502, 'INVALID_TRADE_RESPONSE', uncertain: true);
  }
}

bool tradeMinor(dynamic v, {bool zero = false}) =>
    v is int && v >= (zero ? 0 : 1) && v <= 900000000000;
bool _text(dynamic v, [int max = 8000]) =>
    v is String && v.isNotEmpty && v.length <= max;
Map<String, dynamic> tradeMap(dynamic v) {
  tradeRequire(v is Map);
  return Map<String, dynamic>.from(v as Map);
}

List<Map<String, dynamic>> tradeRows(dynamic v, {int max = 30}) {
  tradeRequire(v is List && v.isNotEmpty && v.length <= max);
  return (v as List).map(tradeMap).toList();
}

void _allocations(dynamic v) {
  final rows = tradeRows(v);
  tradeRequire(rows.map((v) => v['line_id']).toSet().length == rows.length);
  for (final a in rows) {
    tradeRequire(_text(a['line_id'], 128) && tradeMinor(a['amount_minor']));
  }
}

const artistServiceNames = {
  'AVATAR_CREATION': '首次创建数字人档案',
  'AVATAR_HOSTING': '数字人托管',
  'HALO_REVIEW': '认证资料审核',
};
bool customizationDay(dynamic value) {
  if (value is! String || !RegExp(r'^20\d{2}-\d{2}-\d{2}$').hasMatch(value)) {
    return false;
  }
  final date = DateTime.tryParse('${value}T00:00:00Z');
  return date != null && date.toIso8601String().substring(0, 10) == value;
}

void validateCustomizationCalendar(dynamic value) {
  final c = tradeMap(value);
  tradeRequire(c.length == 7 &&
      _text(c['version'], 128) &&
      _text(c['source_ref'], 128) &&
      c['timezone'] == 'Asia/Shanghai' &&
      customizationDay(c['valid_from']) &&
      customizationDay(c['valid_until']));
  final from = DateTime.parse(c['valid_from']),
      until = DateTime.parse(c['valid_until']);
  tradeRequire(
      !until.isBefore(from) && until.difference(from).inDays <= 3 * 366);
  final seen = <String>{};
  for (final key in ['non_working_dates', 'working_dates']) {
    tradeRequire(c[key] is List && c[key].length <= 1100);
    for (final day in c[key]) {
      tradeRequire(customizationDay(day) &&
          day.compareTo(c['valid_from']) >= 0 &&
          day.compareTo(c['valid_until']) <= 0 &&
          seen.add(day));
    }
  }
}

void validateCustomizationDeliveryTerms(dynamic value) {
  final d = tradeMap(value), working = d.containsKey('acceptance_working_days');
  tradeRequire(d.length == (working ? 7 : 5) &&
      _text(d['version'], 128) &&
      _text(d['source_ref'], 128) &&
      _text(d['cancellation_terms']) &&
      [
        'PREVIEW_BEFORE_INTERIM',
        'INTERIM_BEFORE_PREVIEW',
        'SCRIPT_BEFORE_INTERIM'
      ].contains(d['preview_payment_order']));
  if (working) {
    tradeRequire(d['acceptance_working_days'] == 5 &&
        d['acceptance_hours'] == null &&
        d['preview_payment_order'] == 'SCRIPT_BEFORE_INTERIM');
    validateCustomizationCalendar(d['acceptance_calendar']);
  } else {
    tradeRequire(d['acceptance_hours'] is int &&
        d['acceptance_hours'] >= 1 &&
        d['acceptance_hours'] <= 720);
  }
}

String customizationAcceptanceLabel(Map<String, dynamic> terms) =>
    terms['acceptance_working_days'] == 5
        ? '最终成片5个工作日；节假日和调休按本单约定（北京时间），其余阶段须明确确认'
        : "${terms['acceptance_hours']} 小时（原订单约定）";
String customizationDeadlineLabel(Map<String, dynamic> receipt) {
  if (receipt['deadline_at'] == null) {
    return receipt['deadline_basis']?['mode'] == 'EXPLICIT_CONFIRMATION'
        ? '本阶段须明确确认成果，不自动倒计时'
        : '尚待确认收到';
  }
  if (receipt['deadline_basis']?['mode'] != 'WORKING_DAYS') {
    return DateTime.parse(receipt['deadline_at']).toLocal().toString();
  }
  final date = DateTime.parse(receipt['deadline_at'])
      .toUtc()
      .add(const Duration(hours: 8));
  return '${date.toIso8601String().substring(0, 19).replaceFirst('T', ' ')}（北京时间）';
}

bool tradeCustomizationRulesReady(TradeRecord order) =>
    order.quote['customization'] == null ||
    order.quote['customization_change'] != null ||
    order.lines
            .where((l) => ['PRIVATE_CUSTOMIZATION', 'MANUAL_SAMPLE']
                .contains(l['product_profile']?['type']))
            .isNotEmpty &&
        order.lines
            .where((l) => ['PRIVATE_CUSTOMIZATION', 'MANUAL_SAMPLE']
                .contains(l['product_profile']?['type']))
            .every((l) => l['specification']['customization_delivery'] != null);

void validateTradeSpecification(dynamic value) => _spec(value);
void validateTradeStockLicense(dynamic value, {bool snapshot = false}) =>
    tradeRequire(isStockTerms(value, snapshot: snapshot));

void validateTradeAuditionTerms(dynamic value) {
  final d = tradeMap(value);
  final modern = d.containsKey('acceptance_policy');
  tradeRequire(d.length == (modern ? 8 : 7) &&
      _text(d['version'], 128) &&
      _text(d['terms']) &&
      (!modern ||
          d['acceptance_policy'] == 'CONTRACT_20261029' &&
              d['acceptance_hours'] == 48));
  for (final entry in {
    'accept_hours': 168,
    'acceptance_hours': 720,
    'photo_count': 30,
    'video_count': 5,
    'payment_window_minutes': 1440
  }.entries) {
    tradeRequire(d[entry.key] is int &&
        d[entry.key] >= 1 &&
        d[entry.key] <= entry.value);
  }
}

List<Map<String, dynamic>> tradeInstallments(Map<String, dynamic> quote) {
  final raw = quote['installments'];
  tradeRequire(raw is List && raw.length <= 20);
  if ((raw as List).isEmpty) {
    tradeRequire(quote['total_minor'] == 0 &&
        quote['discount'] is Map &&
        quote['discount']['coverage'] == 'FULL');
    return [];
  }
  return tradeRows(raw, max: 20);
}

void _spec(dynamic value, {bool participation = false}) {
  final d = tradeMap(value);
  if (participation) {
    tradeRequire(
        d.length == 2 && _text(d['version'], 128) && _text(d['terms']));
    return;
  }
  if (d.containsKey('copyright_terms')) {
    tradeRequire(isCopyrightTerms(d['copyright_terms']));
  }
  if (d.containsKey('stock_license')) {
    tradeRequire(
        d.length == 3 && _text(d['version'], 128) && _text(d['terms']));
    validateTradeStockLicense(d['stock_license']);
    return;
  }
  if (d.containsKey('audition')) {
    tradeRequire(d.keys.every(
            ['version', 'terms', 'audition', 'additional_terms'].contains) &&
        _text(d['version'], 128) &&
        _text(d['terms']) &&
        (!d.containsKey('additional_terms') || _text(d['additional_terms'])));
    validateTradeAuditionTerms(d['audition']);
    return;
  }
  tradeRequire(_text(d['version'], 128) &&
      _text(d['service_tier'], 100) &&
      _text(d['terms']));
  if (d.containsKey('service')) {
    final v = tradeMap(d['service']);
    tradeRequire(d.length == 5 &&
        v.length == 8 &&
        artistServiceNames.containsKey(v['kind']) &&
        _text(v['rule_version'], 128) &&
        _text(v['source_ref'], 128) &&
        v['retry_limit'] is int &&
        v['retry_limit'] >= 0 &&
        v['retry_limit'] <= 100 &&
        (v['failure_policy'] == 'REFUND_UNDELIVERED' ||
            v['rule_version'] == 'CONTRACT_20261029' &&
                v['kind'] == 'HALO_REVIEW' &&
                v['failure_policy'] == 'REVIEW_FEE_NON_REFUNDABLE'));
    switch (v['kind']) {
      case 'AVATAR_CREATION':
        tradeRequire(v['unit'] == 'PERSON_FIRST' &&
            v['hosting_months'] == null &&
            v['halo_level'] == null);
      case 'AVATAR_HOSTING':
        tradeRequire(v['unit'] == 'AVATAR_MONTH' &&
            v['hosting_months'] is int &&
            v['hosting_months'] >= 1 &&
            v['hosting_months'] <= 120 &&
            v['halo_level'] == null &&
            v['retry_limit'] == 0);
      case 'HALO_REVIEW':
        tradeRequire(v['unit'] == 'HALO_APPLICATION' &&
            [2, 3].contains(v['halo_level']) &&
            v['hosting_months'] == null &&
            v['retry_limit'] == 0);
    }
  } else {
    if (d.containsKey('customization_delivery')) {
      validateCustomizationDeliveryTerms(d['customization_delivery']);
    }
    for (final k in ['sample_seconds', 'final_seconds', 'revision_limit']) {
      tradeRequire(d[k] is int && d[k] >= 0 && d[k] <= 100000);
    }
  }
  tradeRequire(d['deliverables'] is List &&
      d['deliverables'].isNotEmpty &&
      d['deliverables'].length <= 30 &&
      d['deliverables'].every((v) => _text(v, 500)));
}

void _quote(Map<String, dynamic> d) {
  if (d.containsKey('customization_copyright')) {
    tradeRequire(isCopyrightSnapshot(d['customization_copyright']));
  }
  final fullCoverage = d['discount'] is Map &&
      d['discount']['coverage'] == 'FULL' &&
      d['total_minor'] == 0;
  if (d['stock_video'] != null) {
    final stock = tradeMap(d['stock_video']);
    tradeRequire(stock.length == 3 &&
        isContractId('${stock['listing_id']}') &&
        RegExp(r'^[a-f0-9]{64}$').hasMatch('${stock['offer_sha256']}'));
    if (!d.containsKey('commerce')) {
      // Historical stock snapshots predate self-operated checkout.
      tradeRequire(d['transaction_model'] == 'DIRECT_SUPPLIER');
    } else {
      final sale = tradeMap(d['commerce']);
      final prepaid = d['channel'] == 'CUSTODY';
      tradeRequire(d['transaction_model'] == 'PLATFORM_PRINCIPAL' &&
          sale['mode'] == 'SELF_OPERATED' &&
          d['channel'] != 'EXTERNAL' &&
          sale['funding'] == (prepaid ? 'SELF_PREPAID' : 'DIRECT') &&
          isContractId('${sale['responsible_party_id']}') &&
          sale['responsible_party_id'] == sale['payee_party_id'] &&
          RegExp(r'^[a-f0-9]{64}$').hasMatch('${sale['approval_sha256']}'));
    }
    validateTradeStockLicense(stock['license'], snapshot: true);
  }
  if (d['audition'] != null) {
    final audition = tradeMap(d['audition']),
        appointment = tradeMap(audition['appointment']);
    tradeRequire(audition.length == 6 &&
        ['booking_id', 'person_id', 'avatar_id']
            .every((k) => isContractId('${audition[k]}')) &&
        RegExp(r'^[a-f0-9]{64}$').hasMatch('${audition['offer_sha256']}') &&
        audition['performance_rights_granted'] == false &&
        ['OFFLINE', 'ONLINE_MATERIALS'].contains(appointment['mode']) &&
        ['city', 'venue', 'address', 'purpose']
            .every((k) => _text(appointment[k], 2000)) &&
        DateTime.tryParse('${appointment['starts_at']}') != null &&
        DateTime.tryParse('${appointment['ends_at']}') != null &&
        DateTime.parse(appointment['starts_at'])
            .isBefore(DateTime.parse(appointment['ends_at'])) &&
        DateTime.parse(appointment['ends_at'])
                .difference(DateTime.parse(appointment['starts_at']))
                .inHours <=
            24);
  }
  if (d['audition_supplement'] != null) {
    final a = tradeMap(d['audition_supplement']);
    tradeRequire(a.length == 8 &&
        [
          'supplement_id',
          'booking_id',
          'original_order_id',
          'person_id',
          'avatar_id'
        ].every((k) => isContractId('${a[k]}')) &&
        ['original_contract_sha256', 'supplement_sha256']
            .every((k) => RegExp(r'^[a-f0-9]{64}$').hasMatch('${a[k]}')) &&
        a['performance_rights_granted'] == false &&
        d['audition'] == null);
  }
  if (d['participation'] != null) {
    final a = tradeMap(d['participation']);
    tradeRequire(a.length == 7 &&
        ['agreement_id', 'project_id', 'candidate_id', 'avatar_id']
            .every((k) => isContractId('${a[k]}')) &&
        RegExp(r'^[a-f0-9]{64}$').hasMatch('${a['agreement_sha256']}') &&
        a['terms'] is Map &&
        a['cast'] is Map &&
        d['transaction_model'] == 'DIRECT_SUPPLIER');
  }
  if (d['customization'] != null) {
    final source = tradeMap(d['customization']);
    tradeRequire(isContractId('${source['request_id']}') &&
        isContractId('${source['submission_id']}') &&
        source['content_sha256'] is String &&
        RegExp(r'^[a-f0-9]{64}$').hasMatch(source['content_sha256']));
  }
  if (d['customization_finance'] != null) {
    try {
      final finance = tradeMap(d['customization_finance']);
      final snapshot = tradeMap(finance['rule_snapshot']);
      tradeRequire(d['customization'] != null &&
          finance['model'] == 'V5_SELF_OPERATED' &&
          isContractId('${finance['platform_party_id']}') &&
          [
            'HALF_UP_PLATFORM_REMAINDER',
            'LARGEST_REMAINDER_PLATFORM_MAX_ONE_FEN'
          ].contains(finance['rounding']) &&
          snapshot['current_status'] == 'EFFECTIVE' &&
          DateTime.tryParse('${snapshot['effective_at']}') != null);
      financeRules(finance['rules']);
      tradeRequire((finance['rules']['lines'] as List).every((line) =>
          line is Map &&
          line.containsKey('shares') &&
          !line.containsKey('allocation')));
      tradeRequire(
          finance['rules']['release_condition'] == 'DELIVERY_ACCEPTED');
      ContractApi.validateRule(tradeMap(snapshot['content']));
      tradeRequire(snapshot['content']['id'] == d['rule_id']);
    } on AccountError {
      tradeRequire(false);
    }
  }
  if (d['marketplace_finance'] != null) {
    final snap = tradeMap(d['marketplace_finance']),
        a = tradeMap(snap['allocation']);
    tradeRequire(marketplaceAllocationValid(a));
    final savedRule = tradeMap(snap['rule_snapshot']),
        rule = tradeMap(savedRule['content']);
    ContractApi.validateRule(rule);
    tradeRequire(rule['id'] == d['rule_id'] &&
        savedRule['current_status'] == 'EFFECTIVE' &&
        DateTime.tryParse('${savedRule['effective_at']}') != null &&
        DateTime.tryParse('${snap['captured_at']}') != null &&
        d['customization_finance'] == null);
    if (snap['relation_snapshot'] == null) {
      tradeRequire(a['mcn_party_id'] == null && a['mcn_supply_bps'] == 0);
    } else {
      final r = GigRecord.parse(snap['relation_snapshot']);
      tradeRequire(r.kind == 'RELATION' &&
          r.status == 'ACTIVE' &&
          r.owner == a['mcn_party_id'] &&
          r.counterparty == a['supplier_party_id'] &&
          r.data['v5_terms']?['supply_share_bps'] == a['mcn_supply_bps']);
    }
  }
  if (d['commercial'] != null) {
    try {
      gigCommercial(d['commercial']);
    } on AccountError {
      tradeRequire(false);
    }
    tradeRequire(d['transaction_model'] == 'DIRECT_SUPPLIER');
  }
  tradeRequire(d['currency'] == 'CNY' &&
      tradeMinor(d['total_minor'], zero: fullCoverage) &&
      ['ALIPAY', 'APPLE', 'CUSTODY','EXTERNAL'].contains(d['channel']) &&
      ['DIRECT_SUPPLIER', 'PLATFORM_PRINCIPAL']
          .contains(d['transaction_model']) &&
      isContractId('${d['rule_id']}') &&
      DateTime.tryParse('${d['expires_at']}') != null);
  final lines = tradeRows(d['lines']);
  var total = 0;
  for (final l in lines) {
    tradeRequire(_text(l['title'], 200) &&
        _text(l['line_id'], 128) &&
        (isContractId('${l['spec_id']}') ||
            l['spec_id'] == null &&
                l['spec_version'] == null &&
                l['review'] == null &&
                l['line_kind'] == 'OTHER' &&
                l['product_profile']?['version'] == 'V5' &&
                (l['product_profile']?['type'] == 'COMMERCIAL' &&
                        d['participation'] is Map ||
                    l['product_profile']?['type'] == 'AUDITION' &&
                        (d['audition'] is Map ||
                            d['audition_supplement'] is Map))) &&
        isContractId('${l['provider_party_id']}') &&
        ['LICENSE', 'PRODUCTION', 'OTHER'].contains(l['line_kind']) &&
        l['quantity'] is int &&
        l['quantity'] >= 1 &&
        l['quantity'] <= 10000 &&
        tradeMinor(l['unit_minor'], zero: fullCoverage) &&
        tradeMinor(l['total_minor'], zero: fullCoverage) &&
        l['total_minor'] == l['unit_minor'] * l['quantity'] &&
        l['currency'] == 'CNY');
    _spec(l['specification'],
        participation: l['spec_id'] == null &&
            l['product_profile']?['type'] == 'COMMERCIAL' &&
            d['participation'] is Map);
    if (l['specification']['service'] != null) {
      tradeRequire(l['product_profile'] is Map &&
          l['product_profile']['version'] == 'V5' &&
          l['product_profile']['type'] ==
              l['specification']['service']['kind']);
    }
    total += l['total_minor'] as int;
  }
  tradeRequire(total == d['total_minor'] &&
      lines.map((l) => l['line_id']).toSet().length == lines.length);
  if (d['discount'] != null) _discount(d, lines, fullCoverage);
  final installments = tradeInstallments(d);
  final allocated = <String, int>{};
  for (final i in installments) {
    tradeRequire(
        _text(i['key'], 128) && tradeTriggers.containsKey(i['trigger']));
    _allocations(i['allocations']);
    for (final a in tradeRows(i['allocations'])) {
      allocated.update(a['line_id'], (v) => v + (a['amount_minor'] as int),
          ifAbsent: () => a['amount_minor'] as int);
    }
  }
  if (d['artist_service'] != null) {
    final a = tradeMap(d['artist_service']);
    tradeRequire(a.length == 8 &&
        (a['kind'] == 'HALO_REVIEW'
            ? a['avatar_id'] == null
            : isContractId('${a['avatar_id']}')) &&
        ['service_id', 'person_id', 'spec_id']
            .every((k) => isContractId('${a[k]}')) &&
        RegExp(r'^[a-f0-9]{64}$').hasMatch('${a['service_sha256']}') &&
        artistServiceNames.containsKey(a['kind']) &&
        tradeMinor(a['price_minor']) &&
        d['customization'] == null &&
        d['customization_finance'] == null &&
        d['commercial'] == null &&
        d['license_reservation_id'] == null &&
        d['transaction_model'] == 'PLATFORM_PRINCIPAL' &&
        lines.length == 1 &&
        installments.length == 1 &&
        installments.single['trigger'] == 'ORDER_ACCEPTED');
    _spec(a['specification']);
    final l = lines.single,
        ls = tradeMap(l['specification']),
        frozen = tradeMap(a['specification']);
    final actualDeliverables = ls['deliverables'] as List,
        frozenDeliverables = frozen['deliverables'] as List;
    tradeRequire(l['spec_id'] == a['spec_id'] &&
        l['quantity'] == 1 &&
        l['total_minor'] == a['price_minor'] &&
        l['product_profile']?['type'] == a['kind'] &&
        frozen['service']?['kind'] == a['kind'] &&
        ['version', 'service_tier', 'terms'].every((k) => ls[k] == frozen[k]) &&
        actualDeliverables.length == frozenDeliverables.length &&
        List.generate(actualDeliverables.length,
                (i) => actualDeliverables[i] == frozenDeliverables[i])
            .every((equal) => equal) &&
        ls['service'] is Map &&
        (frozen['service'] as Map)
            .keys
            .every((k) => ls['service'][k] == frozen['service'][k]));
  } else {
    tradeRequire(lines.every((l) => l['specification']['service'] == null));
  }
  tradeRequire(fullCoverage ||
      installments.map((i) => i['key']).toSet().length == installments.length &&
          allocated.length == lines.length &&
          lines.every((l) => allocated[l['line_id']] == l['total_minor']));
}

void _discount(
    Map<String, dynamic> quote, List<Map<String, dynamic>> lines, bool full) {
  final d = tradeMap(quote['discount']),
      original = tradeRows(d['original_lines']);
  final rule = tradeMap(d['rule_snapshot']),
      production = tradeMap(rule['production']);
  tradeRequire(d.length == 11 &&
      isContractId('${d['hold_id']}') &&
      isContractId('${d['grant_id']}') &&
      RegExp(r'^[a-f0-9]{64}$').hasMatch('${d['original_quote_sha256']}') &&
      tradeMinor(d['original_total_minor']) &&
      tradeMinor(d['discount_minor']) &&
      quote['total_minor'] == d['original_total_minor'] - d['discount_minor'] &&
      d['coverage'] == (full ? 'FULL' : 'PARTIAL') &&
      d['cashable'] == false &&
      d['refund_forfeit'] == true &&
      ['PRODUCTION_CREDIT', 'PRODUCTION_FREE', 'SERVICE_CREDIT']
          .contains(d['source_kind']) &&
      rule['kind'] == d['source_kind'] &&
      _text(rule['terms']) &&
      production['face_minor'] == d['discount_minor'] &&
      tradeMinor(production['minimum_minor']) &&
      d['original_total_minor'] >= production['minimum_minor'] &&
      production['spec_ids'] is List &&
      original.length == 1 &&
      lines.length == 1 &&
      quote['transaction_model'] == 'PLATFORM_PRINCIPAL' &&
      quote['channel'] != 'APPLE' &&
      quote['customization'] is Map &&
      quote['customization_change'] == null &&
      quote['cocreation'] == null);
  final a = original.single, b = lines.single;
  tradeRequire(a['quantity'] == 1 &&
      b['quantity'] == 1 &&
      a['product_profile']?['type'] == 'PRIVATE_CUSTOMIZATION' &&
      b['product_profile']?['type'] == 'PRIVATE_CUSTOMIZATION' &&
      a['line_kind'] == 'PRODUCTION' &&
      b['line_kind'] == 'PRODUCTION' &&
      ['line_id', 'spec_id', 'provider_party_id', 'currency']
          .every((k) => a[k] == b[k]) &&
      (production['spec_ids'] as List).contains(b['spec_id']) &&
      a['unit_minor'] == d['original_total_minor'] &&
      a['total_minor'] == d['original_total_minor']);
  _spec(a['specification']);
  tradeRequire(tradeSame(a['specification'], b['specification']) &&
      tradeSame(a['product_profile'], b['product_profile']) &&
      a['title'] == b['title']);
}

bool tradeSame(dynamic a, dynamic b) {
  if (a is Map && b is Map) {
    return a.length == b.length &&
        a.keys.every((k) => b.containsKey(k) && tradeSame(a[k], b[k]));
  }
  if (a is List && b is List) {
    return a.length == b.length &&
        List.generate(a.length, (i) => tradeSame(a[i], b[i])).every((v) => v);
  }
  return a == b;
}

String tradeChannel(dynamic channel) =>
    const {'ALIPAY': '支付宝', 'APPLE': 'Apple', 'CUSTODY': '余额（按原资金来源）','EXTERNAL':'外部合同直接付款'}[channel] ??
    '未知渠道';

String tradeSpecificationTitle(Map<String, dynamic> spec) =>
    '${spec['service_tier'] ?? (spec['stock_license'] != null ? (spec['stock_license']['scope'] == 'COMMERCIAL_LIMITED' ? '现成视频商用许可' : '现成视频个人许可') : spec['audition'] != null ? '试镜预约服务' : '参演约定')} / ${spec['version']}';

void validateTradeQuoteData(dynamic value) => _quote(tradeMap(value));

void _contract(dynamic value, String party) {
  final c = tradeMap(value);
  tradeRequire(c['format_version'] == 'contract-content-v1' &&
      isContractId('${c['id']}') &&
      c['object_version'] == 1 &&
      c['current_status'] == 'SEALED' &&
      c['signing_method'] == 'NOT_SIGNED' &&
      c['content_sha256'] is String &&
      RegExp(r'^[a-f0-9]{64}$').hasMatch(c['content_sha256']) &&
      c['party_ids'] is List &&
      c['party_ids'].contains(party) &&
      DateTime.tryParse('${c['created_at']}') != null &&
      c['commitments'] is Map &&
      c['commitments'].isNotEmpty);
  for (final r in tradeRows(c['rule_contents'], max: 100)) {
    ContractApi.validateRule(r);
  }
}

class TradeRecord {
  TradeRecord._(this.raw);
  final Map<String, dynamic> raw;
  String get id => raw['id'];
  String get kind => raw['kind'];
  String get status => raw['current_status'];
  int get version => raw['object_version'];
  String get hash => raw['content_sha256'];
  String? get buyer => raw['buyer_party_id'];
  String get merchant => raw['merchant_party_id'];
  String? get orderId => raw['order_id'];
  Map<String, dynamic> get data => raw['data'];
  Map<String, dynamic> get quote =>
      kind == 'ORDER' ? tradeMap(data['quote']) : data;
  List<Map<String, dynamic>> get lines => tradeRows(quote['lines']);
  String get title => ['QUOTE', 'ORDER'].contains(kind)
      ? lines.map((l) => l['title']).join('、')
      : kind == 'PAYMENT'
          ? data['title']
          : kind == 'LEGACY'
              ? '历史单 ${data['source_order_id']}'
              : tradeKinds[kind]!;
  int get amount => ['QUOTE', 'ORDER'].contains(kind)
      ? quote['total_minor']
      : kind == 'LEGACY'
          ? tradeRows(data['original_lines'])
              .fold(0, (a, l) => a + (l['amount_minor'] as int))
          : data['amount_minor'] ?? data['unit_minor'];
  bool isBuyer(String party) => buyer == party;
  String get displayStatus {
    if(kind=='ORDER' && status=='OPEN' && quote['commerce']?['mode']=='EXTERNAL_CONTRACT'){
      return externalMilestonesComplete ? '外部合同各付款节点已核验' : '外部合同待核验';
    }
    return tradeStatuses[status] ?? status;
  }

  bool get externalMilestonesComplete {
    if(kind!='ORDER' || status!='OPEN' || quote['channel']!='EXTERNAL' ||
        quote['commerce']?['mode']!='EXTERNAL_CONTRACT' ||
        data['financial']['refunded_minor']!=0) return false;
    final facts=data['contract_facts'];
    if(facts is! List || buyer==null) return false;
    bool verified(String? key,int amount)=>facts.whereType<Map>().any((f)=>
        f['key']==key && f['status']=='VERIFIED' && f['currency']=='CNY' &&
        f['contract_sha256']==data['contract']['content_sha256'] &&
        f['amount_minor']==amount && f['payer_party_id']==buyer && f['payee_party_id']==merchant);
    final steps=tradeRows(quote['installments']);
    return verified(null,0) && steps.isNotEmpty && steps.every((step)=>
        verified(step['key'],tradeRows(step['allocations']).fold<int>(
            0,(sum,a)=>sum+(a['amount_minor'] as int))));
  }

  bool get refundable =>
      kind == 'PAYMENT' &&
      status == 'SUCCEEDED' &&
      data['proof'] is Map &&
      data['proof']['status'] == 'SUCCEEDED' &&
      _text(data['transaction_id'], 128);
  static TradeRecord parse(dynamic value, String party,
      {String? id, String? kind}) {
    final r = tradeMap(value);
    final hasAccounting = r['kind']=='ORDER' && r.containsKey('accounting');
    tradeRequire(r.length == (hasAccounting ? 12 : 11) &&
        [
          'id',
          'kind',
          'buyer_party_id',
          'merchant_party_id',
          'parent_id',
          'order_id',
          'created_by',
          'current_status',
          'object_version',
          'content_sha256',
          'data'
        ].every(r.containsKey));
    tradeRequire(isContractId('${r['id']}') &&
        (id == null || r['id'] == id) &&
        (kind == null || r['kind'] == kind) &&
        _statuses[r['kind']]?.contains(r['current_status']) == true &&
        r['object_version'] is int &&
        r['object_version'] >= 1 &&
        r['object_version'] <= 100000 &&
        isContractId('${r['merchant_party_id']}') &&
        (r['buyer_party_id'] == party || r['merchant_party_id'] == party) &&
        r['content_sha256'] is String &&
        RegExp(r'^[a-f0-9]{64}$').hasMatch(r['content_sha256']));
    for (final k in ['buyer_party_id', 'parent_id', 'order_id', 'created_by']) {
      tradeRequire(r[k] == null || isContractId('${r[k]}'));
    }
    final d = tradeMap(r['data']);
    r['data'] = d;
    switch (r['kind']) {
      case 'QUOTE':
        _quote(d);
      case 'ORDER':
        final orderQuote = tradeMap(d['quote']);
        _quote(orderQuote);
        if (orderQuote['stock_video'] != null &&
            orderQuote.containsKey('commerce')) {
          tradeRequire(orderQuote['commerce']['payee_party_id'] ==
              r['merchant_party_id']);
        }
        _contract(d['contract'], party);
        final f = tradeMap(d['financial']);
        for (final k in ['received_minor', 'refunded_minor', 'net_minor']) {
          tradeRequire(tradeMinor(f[k], zero: true));
        }
        tradeRequire(
            f['net_minor'] == f['received_minor'] - f['refunded_minor']);
        if (hasAccounting) {
          final amounts=tradeMap(r['accounting']);
          final mode=d['quote']['commerce']?['mode']??'HISTORICAL';
          final funding=d['quote']['commerce']?['funding'];
          const keys=['contract_minor','channel_net_minor','prepaid_consumed_minor',
            'external_verified_minor','legacy_net_minor'];
          tradeRequire(amounts.length==6 && amounts['mode']==mode &&
              keys.every((k)=>tradeMinor(amounts[k],zero:true)) &&
              amounts['contract_minor']==d['quote']['total_minor'] &&
              amounts['channel_net_minor']==(funding=='DIRECT'?f['net_minor']:0) &&
              amounts['prepaid_consumed_minor']==(funding=='SELF_PREPAID'?f['net_minor']:0) &&
              amounts['legacy_net_minor']==(mode=='HISTORICAL'?f['net_minor']:0) &&
              amounts['external_verified_minor']<=amounts['contract_minor'] &&
              (mode=='EXTERNAL_CONTRACT'?f['received_minor']==0:amounts['external_verified_minor']==0));
        }
        if (r['current_status'] == 'REWARD_FUNDED') {
          tradeRequire(d['quote']['discount']?['coverage'] == 'FULL' &&
              d['quote']['total_minor'] == 0 &&
              f['received_minor'] == 0 &&
              f['refunded_minor'] == 0);
        }
      case 'PAYMENT':
      case 'REFUND':
        tradeRequire(['ALIPAY', 'APPLE', 'CUSTODY'].contains(d['provider']) &&
            ['SANDBOX', 'PRODUCTION'].contains(d['environment']) &&
            d['currency'] == 'CNY' &&
            tradeMinor(d['amount_minor']));
        _allocations(d['allocations']);
        tradeRequire(tradeRows(d['allocations'])
                .fold<int>(0, (a, l) => a + (l['amount_minor'] as int)) ==
            d['amount_minor']);
        if (r['kind'] == 'PAYMENT') {
          tradeRequire(
              _text(d['title'], 200) && _text(d['installment_key'], 128));
        } else {
          tradeRequire(
              isContractId('${d['payment_id']}') && _text(d['reason'], 2000));
        }
      case 'LEGACY':
        tradeRequire(d['currency'] == 'CNY' &&
            d['payment_verified'] == false &&
            _text(d['original_terms']) &&
            _text(d['source_system'], 128) &&
            _text(d['source_order_id'], 128));
        for (final l in tradeRows(d['original_lines'])) {
          tradeRequire(_text(l['line_id'], 128) &&
              tradeMinor(l['amount_minor'], zero: true) &&
              ['REPORTED_PAID', 'REPORTED_UNPAID', 'UNKNOWN']
                  .contains(l['reported_status']));
        }
      case 'SPEC':
        _spec(d['specification']);
        if (d['specification']['service'] != null) {
          tradeRequire(d['product_profile'] is Map &&
              d['product_profile']['version'] == 'V5' &&
              d['product_profile']['type'] ==
                  d['specification']['service']['kind']);
        }
        tradeRequire(tradeMinor(d['unit_minor']) && d['currency'] == 'CNY');
    }
    return TradeRecord._(r);
  }
}

String tradeMoney(int minor) {
  final yuan = (minor ~/ 100)
      .toString()
      .replaceAllMapped(RegExp(r'(\d)(?=(\d{3})+$)'), (m) => '${m[1]},');
  return '¥$yuan.${(minor % 100).toString().padLeft(2, '0')}';
}

int? tradeParseYuan(String text) {
  if (!RegExp(r'^\d{1,10}(\.\d{1,2})?$').hasMatch(text.trim())) return null;
  final parts = text.trim().split('.');
  final n = int.parse(parts.first) * 100 +
      (parts.length == 2 ? int.parse(parts[1].padRight(2, '0')) : 0);
  return tradeMinor(n) ? n : null;
}

Map<String, int> tradeRefundRemaining(
    TradeRecord payment, List<TradeRecord> refunds) {
  final values = {
    for (final a in tradeRows(payment.data['allocations']))
      a['line_id'] as String: a['amount_minor'] as int
  };
  for (final r in refunds.where((r) =>
      r.kind == 'REFUND' &&
      r.data['payment_id'] == payment.id &&
      !['REJECTED', 'FAILED'].contains(r.status))) {
    for (final a in tradeRows(r.data['allocations'])) {
      values.update(a['line_id'], (v) => v - (a['amount_minor'] as int),
          ifAbsent: () => 0);
    }
  }
  return {for (final e in values.entries) e.key: e.value < 0 ? 0 : e.value};
}

String tradeError(Object e, {bool writing = false}) {
  if (e is! AccountError) return '返回内容无法识别，请重新读取。';
  const contractErrors = {
    'PARTICIPATION_MILESTONE_REQUIRED': '本期约定的履约节点尚未确认，未建立付款记录。请回原参演约定核对。',
    'WALLET_BALANCE_INSUFFICIENT': '可消费余额不足，本次未扣款。请核对消费钱包后再回原订单办理。',
    'CONSUMER_MONTHLY_LIMIT_EXCEEDED':
        '本次操作超过你设置的月度额度，请到个人月度限额核对占用和待确认金额；不要重复付款。',
    'CONSUMER_LIMIT_COOLING_PERIOD': '提高额度还需要等待，请刷新并核对最早可确认时间。',
    'CONSUMER_LIMIT_CHANGE_NOT_PENDING': '该提额申请已处理或不存在，请读取当前记录。',
    'CONSUMER_LIMIT_UNCHANGED': '额度与当前设置相同，请读取当前记录。',
    'CONSUMER_USAGE_REVIEW_REQUIRED': '本月记录需要核对，暂不显示可用额度，请联系平台。',
    'FINANCE_ROUNDING_REVIEW_REQUIRED': '历史分钱存在尾差异常，旧账保留，暂停新增付款并等待人工复核。',
    'MARKETPLACE_CONTRACT_RULE_REQUIRED':
        '缺少已生效的分配规则，请工作人员维护现货18%或商单22%规则后核对原请求。',
    'MARKETPLACE_CONTRACT_RATE_MISMATCH': '分配规则类别或费率不符，请工作人员核对，暂不能进入付款。',
    'COMMERCIAL_CONTRACT_RATE_MISMATCH': '提案仍采用旧费率，请核对新版商单约定。',
    'MCN_V5_TERMS_REQUIRED': '机构协议尚无双方确认的供给收益比例，请双方重新约定，不自动换算。',
    'COMMERCIAL_CONTRACT_OFFER_REQUIRED': '此旧提案不适用于新版报价，请核对已确认的新提案。',
    'COMMERCIAL_CONTRACT_OFFER_CHANGED': '提案、规则或机构关系不一致，请核对原条款。',
    'COMMERCIAL_SOURCE_REQUIRED': '请先选择已由买家确认的正式商单提案。',
    'CUSTOMIZATION_CONTRACT_VERSION_REQUIRED': '该规格已不用于新报价，请选择新版；旧订单保留原约定。',
    'CUSTOMIZATION_CALENDAR_COVERAGE_REQUIRED':
        '该日期的验收安排尚未确认，请联系平台处理；仍可主动确认成果或提出异议。',
    'CUSTOMIZATION_ACCEPTANCE_CLOCK_MISMATCH': '验收计时记录需核对，暂不自动确认。',
  };
  if (contractErrors.containsKey(e.code)) return contractErrors[e.code]!;
  if (e.code == 'INVALID_TRADE_RESPONSE') {
    return writing ? '返回内容无法核对，操作结果未知。请恢复原请求核对。' : '交易记录格式无法识别，请重新读取。';
  }
  if (e.code == 'LICENSE_PAYMENT_NOT_READY') {
    return '许可约定的生效付款金额尚未核实。付款仍须满足签署、身份及权属核验，不能代替许可办理。';
  }
  if (e.code == 'CUSTOMIZATION_PAYMENT_RULES_PENDING') {
    return '这笔旧订单缺少已确认的定制付款条款，暂不能办理付款。请由平台核对原约定，不会自动补用新规则。';
  }
  if (['CUSTOMIZATION_PAYMENT_PAUSED', 'CUSTOMIZATION_CHANGE_PAYMENT_REVERSED']
      .contains(e.code)) {
    return '原制作或追加订单有问题待处理，付款已暂停。请从原项目查看售后记录。';
  }
  if (e.code == 'INSTALLMENT_NOT_READY') {
    return '当前具体版本尚未满足这笔原付款节点。请先回制作项目核对预览或成片确认。';
  }
  if (e.code == 'CUSTOMIZATION_CANCELLATION_REVIEW_REQUIRED') {
    return '请先从原制作项目申请取消并等待独立核定应退金额，再办理原付款退款。';
  }
  if (e.code == 'CUSTOMIZATION_REFUND_EXCEEDS_DECISION') {
    return '本次申请超过原项目独立核定的可退款金额，请核对已申请及实际退款。';
  }
  if (e.code == 'CUSTOMIZATION_ORDER_EXISTS') {
    return '这份故事已有一笔订单，请返回需求查看原订单，不要重建。';
  }
  if (['CUSTOMIZATION_SOURCE_CHANGED', 'CUSTOMIZATION_NOT_QUOTABLE']
      .contains(e.code)) {
    return '故事版本或受理进度已有变化，请返回需求核对当前版本、补充要求与报价。';
  }
  if (e.status == 503 || e.uncertain) {
    return writing
        ? '服务暂不可用或连接中断，操作结果未知。原请求已保留，请恢复核对，不要另建付款或退款。'
        : '暂时无法读取服务器结果，请稍后重新核对。';
  }
  return e.message;
}
