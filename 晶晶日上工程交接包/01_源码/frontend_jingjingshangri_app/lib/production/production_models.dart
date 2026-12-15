import '../account/account_api.dart';
import '../contracts/contract_api.dart';
import '../trade/trade_models.dart'
    show validateTradeSpecification, customizationDay;

const productionStages = {
  'SCRIPT': '剧本',
  'SAMPLE': '样片',
  'ROUGH_CUT': '粗剪',
  'FINAL': '最终成片'
};
const productionStatuses = {
  'IN_REVIEW': '独立审核中',
  'READY': '开工依据已审核',
  'IN_PROGRESS': '制作中',
  'ACCEPTED': '当前最终版本已验收',
  'REJECTED': '审核未通过',
  'APPROVED': '审核通过',
  'UPLOADING': '文件上传中',
  'FAILED': '未完成',
  'RECORDED': '意见已记录',
  'QUEUED': '已进入队列',
  'PENDING': '等待处理',
  'SUCCEEDED': '服务任务已完成',
  'DELETE_REQUIRED': '等待删除',
  'DELETING': '正在删除',
  'DELETED': '已删除'
};
void productionRequire(bool condition) {
  if (!condition) {
    throw const AccountError(503, 'INVALID_PRODUCTION_RESPONSE',
        uncertain: true);
  }
}

Map<String, dynamic> productionMap(dynamic value) {
  productionRequire(value is Map<String, dynamic>);
  return Map<String, dynamic>.from(value as Map);
}

bool _hash(dynamic v) => v is String && RegExp(r'^[a-f0-9]{64}$').hasMatch(v);
bool _id(dynamic v) => v is String && isContractId(v);
bool _number(dynamic v, {int min = 0, int max = 4294967294}) =>
    v is int && v >= min && v <= max;
bool _text(dynamic v, int max) =>
    v is String && v.trim().isNotEmpty && v.length <= max;
void _keys(Map<String, dynamic> d, List<String> required,
    [List<String> optional = const []]) {
  productionRequire(required.every(d.containsKey) &&
      d.keys.every((k) => [...required, ...optional].contains(k)));
}

class ProductionRecord {
  ProductionRecord._(this.raw);
  final Map<String, dynamic> raw;
  String get id => raw['id'];
  String get kind => raw['kind'];
  String get orderId => raw['order_id'];
  String? get projectId => raw['project_id'];
  String get status => raw['current_status'];
  int get version => raw['object_version'];
  String get hash => raw['content_sha256'];
  Map<String, dynamic> get data => raw['data'];
  String get stage => data['stage'];
  bool current(ProductionRecord project) =>
      kind == 'VERSION' && project.data['current'][stage] == id;
  bool accepted(ProductionRecord project) =>
      current(project) && project.data['accepted'][stage] == id;
  bool buyer(String party) =>
      kind == 'PROJECT' && data['buyer_party_id'] == party;

  static ProductionRecord parse(dynamic value,
      {String? id, String? kind, String? projectId}) {
    final r = productionMap(value);
    _keys(r, [
      'id',
      'kind',
      'project_id',
      'order_id',
      'created_by',
      'current_status',
      'object_version',
      'content_sha256',
      'data'
    ]);
    const states = {
      'PROJECT': ['IN_REVIEW', 'READY', 'IN_PROGRESS', 'ACCEPTED', 'REJECTED'],
      'VERSION': ['IN_REVIEW', 'APPROVED', 'REJECTED'],
      'FILE': ['UPLOADING', 'READY', 'FAILED'],
      'FEEDBACK': ['RECORDED'],
      'GENERATION': ['QUEUED', 'PENDING', 'SUCCEEDED'],
      'DIGITAL_ASSET': ['READY', 'DELETE_REQUIRED', 'DELETING', 'DELETED']
    };
    productionRequire(_id(r['id']) &&
        _id(r['order_id']) &&
        (r['project_id'] == null || _id(r['project_id'])) &&
        (r['created_by'] == null || _id(r['created_by'])) &&
        _number(r['object_version'], min: 1, max: 100000) &&
        _hash(r['content_sha256']) &&
        states[r['kind']]?.contains(r['current_status']) == true &&
        (id == null || r['id'] == id) &&
        (kind == null || r['kind'] == kind) &&
        (projectId == null || r['project_id'] == projectId));
    final d = productionMap(r['data']);
    if (r['kind'] == 'PROJECT') {
      _keys(d, [
        'line_id',
        'buyer_party_id',
        'merchant_party_id',
        'producer_party_id',
        'script_version_id',
        'license_project_id',
        'assignee_account_id',
        'purpose',
        'territory',
        'consent_ids',
        'evidence_asset_id',
        'specification',
        'quantity',
        'contract_sha256',
        'current',
        'accepted',
        'revisions',
        'change_requests',
        'review'
      ], [
        'assignment_reason'
      ]);
      productionRequire(_text(d['line_id'], 128) &&
          [
            'buyer_party_id',
            'merchant_party_id',
            'producer_party_id',
            'script_version_id',
            'assignee_account_id',
            'evidence_asset_id'
          ].every((k) => _id(d[k])) &&
          (d['license_project_id'] == null || _id(d['license_project_id'])) &&
          _text(d['purpose'], 100) &&
          _text(d['territory'], 100) &&
          _hash(d['contract_sha256']) &&
          _number(d['quantity'], min: 1, max: 100000) &&
          _number(d['change_requests']) &&
          d['consent_ids'] is List &&
          d['consent_ids'].length <= 20 &&
          (d['consent_ids'] as List).every(_id));
      for (final name in ['current', 'accepted', 'revisions']) {
        final items = productionMap(d[name]);
        productionRequire(items.keys.every(productionStages.containsKey) &&
            items.values
                .every((v) => name == 'revisions' ? _number(v) : _id(v)));
      }
      final s = productionMap(d['specification']);
      validateTradeSpecification(s);
    } else if (r['kind'] == 'VERSION') {
      _keys(d, [
        'stage',
        'revision',
        'file_id',
        'preview_file_id',
        'basis_version_id',
        'note',
        'review'
      ], [
        'last_feedback_id'
      ]);
      productionRequire(productionStages.containsKey(d['stage']) &&
          _number(d['revision'], min: 1, max: 100000) &&
          _id(d['file_id']) &&
          _id(d['preview_file_id']) &&
          (d['basis_version_id'] == null || _id(d['basis_version_id'])) &&
          _text(d['note'], 2000) &&
          (!d.containsKey('last_feedback_id') || _id(d['last_feedback_id'])));
    } else if (r['kind'] == 'FILE') {
      _keys(d, ['object_key', 'media_type', 'byte_size', 'content_sha256'],
          ['phase3_transfer_id', 'declared_purpose', 'upload_origin']);
      final multipart = _id(d['phase3_transfer_id']);
      const docx = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
      final limit = !multipart ? 52428800 : d['media_type'] != 'video/mp4'
          ? 20 * 1024 * 1024
          : d['declared_purpose'] == 'PROJECT_PREVIEW' ? 500000000 : 2000000000;
      productionRequire((d['phase3_transfer_id'] == null ||
              multipart && ['DIRECT', 'OPERATOR_ASSISTED'].contains(d['upload_origin'])) &&
          (d['declared_purpose'] == null ||
              multipart && ['PROJECT_PREVIEW', 'PROJECT_FINAL', 'PROJECT_DOCUMENT'].contains(d['declared_purpose'])) &&
          _text(d['object_key'], 512) &&
          [
            'text/plain',
            'video/mp4',
            'audio/mpeg',
            'image/png',
            'application/pdf',
            if (multipart) docx,
          ].contains(d['media_type']) &&
          _number(d['byte_size'], min: 1, max: limit) &&
          _hash(d['content_sha256']));
    } else if (r['kind'] == 'FEEDBACK') {
      _keys(d, ['version_id', 'stage', 'decision', 'note', 'checklist'],
          ['change_kind', 'acceptance_method', 'acceptance_receipt']);
      if (d.containsKey('acceptance_receipt')) {
        final receipt = productionMap(d['acceptance_receipt']);
        _keys(receipt, [
          'delivery_id',
          'version_id',
          'notification_event_id',
          'view_observed_at',
          'notified_at',
          'started_at',
          'deadline_at',
          'buyer_account_id',
          'job_id'
        ], [
          'deadline_basis'
        ]);
        productionRequire(_id(receipt['delivery_id']) &&
            receipt['version_id'] == d['version_id'] &&
            _number(receipt['notification_event_id'], min: 1));
        for (final key in [
          'view_observed_at',
          'notified_at',
          'started_at',
          'deadline_at'
        ]) {
          productionRequire(receipt[key] == null ||
              receipt[key] is String &&
                  DateTime.tryParse(receipt[key]) != null);
        }
        for (final key in ['buyer_account_id', 'job_id']) {
          productionRequire(receipt[key] == null || _id(receipt[key]));
        }
        productionRequire(receipt['view_observed_at'] != null &&
            _id(receipt['buyer_account_id']));
        if (d['acceptance_method'] == 'BUYER_EXPLICIT') {
          productionRequire(receipt['buyer_account_id'] == r['created_by']);
        } else {
          productionRequire(d['acceptance_method'] == 'AGREED_TIMEOUT' &&
              receipt['started_at'] != null &&
              receipt['job_id'] != null);
        }
        if (receipt['started_at'] != null) {
          productionRequire(
              receipt['notified_at'] != null && receipt['deadline_at'] != null);
        }
        if (receipt.containsKey('deadline_basis')) {
          final basis = productionMap(receipt['deadline_basis']);
          if (basis['mode'] == 'EXPLICIT_CONFIRMATION') {
            _keys(basis, ['mode']);
            productionRequire(d['stage'] != 'FINAL' &&
                receipt['notified_at'] != null &&
                receipt['started_at'] == null &&
                receipt['deadline_at'] == null &&
                receipt['job_id'] == null);
          } else {
            _keys(basis, [
              'mode',
              'days',
              'timezone',
              'calendar_version',
              'calendar_sha256',
              'received_date',
              'deadline_date'
            ]);
            productionRequire(d['stage'] == 'FINAL' &&
                basis['mode'] == 'WORKING_DAYS' &&
                basis['days'] == 5 &&
                basis['timezone'] == 'Asia/Shanghai' &&
                _text(basis['calendar_version'], 128) &&
                _hash(basis['calendar_sha256']) &&
                customizationDay(basis['received_date']) &&
                customizationDay(basis['deadline_date']) &&
                receipt['started_at'] != null &&
                receipt['job_id'] != null);
          }
        }
      }
      if (d.containsKey('change_kind')) {
        productionRequire(d['change_kind'] == null ||
            ['PLATFORM_CORRECTION', 'CREATIVE_CHANGE']
                .contains(d['change_kind']));
      }
      if (d.containsKey('acceptance_method')) {
        productionRequire(['BUYER_EXPLICIT', 'AGREED_TIMEOUT']
            .contains(d['acceptance_method']));
      }
      productionRequire(_id(d['version_id']) &&
          productionStages.containsKey(d['stage']) &&
          ['ACCEPT', 'REQUEST_CHANGES'].contains(d['decision']) &&
          _text(d['note'], 4000));
      if (d['acceptance_method'] == 'AGREED_TIMEOUT') {
        productionRequire(d['decision'] == 'ACCEPT' && d['checklist'] == null);
      } else if (d['decision'] == 'ACCEPT') {
        final checks = productionMap(d['checklist']);
        final names = productionCheckNames(d['stage']);
        _keys(checks, names);
        productionRequire(checks.values.every((v) => v == true));
      } else {
        productionRequire(d['checklist'] == null);
      }
    }
    if (d.containsKey('review') && d['review'] != null) {
      final review = productionMap(d['review']);
      productionRequire(['APPROVED', 'REJECTED'].contains(review['decision']) &&
          _text(review['reason'], 2000) &&
          _id(review['account_id']) &&
          review['method'] == 'EXTERNAL_MANUAL_REVIEW');
    }
    return ProductionRecord._({...r, 'data': d});
  }
}

List<String> productionCheckNames(String stage) => stage == 'SCRIPT'
    ? ['script_reviewed']
    : [
        'script_reviewed',
        'specification_reviewed',
        'audio_reviewed',
        'branding_reviewed'
      ];
const productionChecks = {
  'script_reviewed': '剧本内容',
  'specification_reviewed': '交付规格',
  'audio_reviewed': '声音',
  'branding_reviewed': '内容标识'
};
String productionError(AccountError e, {bool writing = false}) {
  if (e.status == 412) return '内容已更新，请重新查看当前版本，再填写并确认。本次旧决定不会自动重放。';
  const messages = {
    'CUSTOMIZATION_NOT_STARTED': '尚未由受派制作人开工，请核对首款与项目审核。',
    'CUSTOMIZATION_PAUSED': '项目已暂停，请从原项目查看问题与处理记录。',
    'CUSTOMIZATION_CANCELLED': '原委托已取消，不能继续制作或下载，请核对退款进度。',
    'CUSTOMIZATION_PREVIEW_NOT_VIEWED': '请先真实读取并打开当前正式版本。读取或播放失败不算已查看。',
    'CUSTOMIZATION_NOTIFICATION_NOT_RECEIVED': '请先确认收到当前正式交付通知，再明确确认收讫。',
    'CUSTOMIZATION_CHANGE_KIND_REQUIRED': '请区分纠正原约定错误与新增创作要求。',
    'CUSTOMIZATION_CHANGE_QUOTE_REQUIRED':
        '原订单创意修改次数已用完。新增要求请从原项目开问题单，另行报价、确认和付款。',
    'CUSTOMIZATION_CASE_ALREADY_OPEN': '原项目已有一份未解决的问题，请先查看原处理记录。',
    'CUSTOMIZATION_CONTRACT_VERSION_REQUIRED': '该规格已不用于新报价，请选择新版；旧订单保留原约定。',
    'CUSTOMIZATION_CALENDAR_COVERAGE_REQUIRED':
        '该日期的验收安排尚未确认，请联系平台处理；仍可主动确认成果或提出异议。',
    'CUSTOMIZATION_ACCEPTANCE_CLOCK_MISMATCH': '验收计时记录需核对，暂不自动确认。',
    'CUSTOMIZATION_INTERIM_PAYMENT_REQUIRED': '请先核对原订单的中间补款节点。预览或成片确认不表示钱已到账。',
    'CUSTOMIZATION_REFUND_RECONCILIATION_REQUIRED':
        '收退款记录与取消决定需要进一步核对，不能记为已退款。',
    'INVALID_PRODUCTION_RESPONSE': '制作服务返回内容不完整，请重新核对。',
    'CURRENT_APPROVED_VERSION_REQUIRED': '只有当前审核通过的版本可以审阅与确认。请返回项目读取最新版本。',
    'FINAL_DELIVERY_NOT_READY': '完成当前最终版本验收和约定付款后，才能下载原片。',
    'REVISION_LIMIT_REACHED': '本单约定修改次数已用完，请按原约定与制作方协商。',
    'PRODUCTION_PAYMENT_REQUIRED': '开工付款尚未核实，请前往原订单核对付款记录。',
    'PRODUCTION_ORDER_BLOCKED': '原订单当前财务状态不允许制作或交付，请查看订单。',
    'PRODUCTION_LICENSE_NOT_READY': '项目许可尚未满足，付款不代替签约、权属与许可核验。',
    'PRODUCTION_CONSENT_NOT_AVAILABLE': '本人同意当前不覆盖制作用途，暂不能读取或交付。',
    'PRODUCTION_NOT_READY': '开工依据尚未通过独立审核，请等待核对。',
    'PREVIOUS_VERSION_NOT_ACCEPTED': '前一阶段的当前版本尚未确认，请先核对。',
    'PRIVATE_CONTENT_MISMATCH': '私有文件校验不一致，已停止展示，请重新读取。',
    'PRODUCTION_BUYER_REQUIRED': '仅买方当前负责人可以提交版本意见。',
    'PROVIDER_NOT_ENABLED': '生成服务尚未开通，不会创建演示任务或视频。',
  };
  final specific = messages[e.code];
  if (specific != null &&
      !(writing &&
          e.uncertain &&
          ['INVALID_PRODUCTION_RESPONSE', 'PRIVATE_CONTENT_MISMATCH']
              .contains(e.code))) {
    return specific;
  }
  if (writing && e.uncertain) return '提交结果尚未确认。请保留本页，恢复原请求核对，系统不会另建同一份意见。';
  return e.status >= 500 || e.code == 'NETWORK_UNKNOWN'
      ? writing
          ? '制作办理暂未完成，请核对原记录后再办理。'
          : '制作服务暂时无法读取，请检查网络后重新读取。重读不会重复提交业务。'
      : e.message;
}
