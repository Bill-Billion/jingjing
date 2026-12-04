import '../rights/rights_models.dart';
import '../account/account_api.dart';

const artistKinds = {
  'IDENTITY': '实名记录',
  'CONSENT': '本人同意',
  'DELEGATION': '机构委托',
  'LOOK': '造型版本',
  'VOICE': '声音版本',
  'HALO': '认证申请',
  'APPEAL': '异议记录',
  'SERVICE': '创建与托管',
  'LISTING': '公开展示',
};
const artistFeatures = {'FACE': '形象 / 脸部', 'VOICE': '声音'};
const artistPurposes = {
  'PRIVATE_ARCHIVE': '仅私人档案',
  'PUBLIC_DISPLAY': '公开展示',
  'PROJECT_PRODUCTION': '具体项目制作',
  'STOCK_LICENSE': '个人现货许可',
  'STOCK_COMMERCIAL': '独立商用现货许可',
  'NEW_GENERATION': '重新生成',
  'COOPERATION_SUBMISSION': '合作投稿',
  'AUDITION_SAMPLES': '试镜取样',
  'LONG_LIVED_MODEL': '长期模型（未启用）',
};
const artistActions = {
  'READ_PROFILE': '查看艺人资料',
  'MANAGE_MATERIALS': '代传和管理材料',
  'MANAGE_AVATARS': '管理数字人与版本',
  'SUBMIT_LISTING': '提交公开展示申请',
  'SUBMIT_COOPERATION': '提交合作意向',
  'MANAGE_AUDITIONS': '管理试镜事项',
  'COMMISSION_PRODUCTION': '委托制作',
};
const artistStatuses = {
  'ACTIVE': '有效',
  'SUSPENDED': '已暂停',
  'UNVERIFIED': '尚未核验',
  'VERIFIED': '已核验',
  'DUPLICATE_PERSON': '真人重复，需核对',
  'UNKNOWN': '结果待核对',
  'PENDING': '核验中',
  'SUBMITTED': '待独立审核',
  'APPROVED': '审核通过',
  'REJECTED': '未通过',
  'NEEDS_MATERIAL': '待补充材料',
  'WITHDRAWN': '已撤回',
  'RECORDED': '版本已保存',
  'REQUESTED': '已申请，等待报价或付款',
  'READY': '已具备服务办理条件',
  'DELIVERED': '服务结果已记录',
  'CANCELLED': '已取消',
  'REFUND_REQUIRED': '待办理退款',
  'REFUNDED': '退款已核实',
  'FAILED': '免费服务未交付',
};
const artistServiceKinds = {
  'AVATAR_CREATION': '首次创建服务',
  'AVATAR_HOSTING': '数字人托管',
  'HALO_REVIEW': '认证审核服务',
};
const artistMedia = {
  'jpg': 'image/jpeg',
  'jpeg': 'image/jpeg',
  'png': 'image/png',
  'mp4': 'video/mp4',
  'mp3': 'audio/mpeg',
  'wav': 'audio/wav',
  'pdf': 'application/pdf',
  'txt': 'text/plain',
};
const artistPrivateMedia = {
  ...artistMedia,
  'webp': 'image/webp',
  'heic': 'image/heic',
  'heif': 'image/heif',
  'm4a': 'audio/x-m4a',
};
int? artistMultipartLimit(String type) => switch (type) {
      'image/jpeg' ||
      'image/png' ||
      'image/webp' ||
      'image/heic' ||
      'image/heif' ||
      'application/pdf' =>
        20 * 1024 * 1024,
      'audio/mpeg' ||
      'audio/wav' ||
      'audio/mp4' ||
      'audio/x-m4a' =>
        25 * 1024 * 1024,
      'video/mp4' => 200000000,
      _ => null,
    };
const maxArtistBytes = 8 * 1024 * 1024;

class ArtistPublicMediaItem {
  ArtistPublicMediaItem._(this.id, this.type, this.kind, this.size, this.hash,
      this.hasPortraitPreviews);
  final bool hasPortraitPreviews;
  final String id, type, kind, hash;
  final int size;
  String get label => const {
        'IMAGE': '图片',
        'AUDIO': '声音',
        'VIDEO': '视频',
        'DOCUMENT': '文档'
      }[kind]!;
  String get extension =>
      artistMedia.entries.firstWhere((e) => e.value == type).key;

  static ArtistPublicMediaItem parse(dynamic value) {
    final d = artistMap(value);
    final sizes = d['portrait_preview_sizes'];
    artistRequire((d.length == 5 && !d.containsKey('portrait_preview_sizes') ||
            d.length == 6 &&
                d['media_type'] == 'image/jpeg' &&
                sizes is List &&
                sizes.length == 2 &&
                sizes[0] == 640 &&
                sizes[1] == 1280) &&
        artistId(d['asset_id']) &&
        d['byte_size'] is int &&
        d['byte_size'] > 0 &&
        d['byte_size'] <= maxArtistBytes &&
        artistHash(d['content_sha256']) &&
        const {
              'image/jpeg': 'IMAGE',
              'image/png': 'IMAGE',
              'audio/mpeg': 'AUDIO',
              'audio/wav': 'AUDIO',
              'video/mp4': 'VIDEO',
              'application/pdf': 'DOCUMENT',
              'text/plain': 'DOCUMENT'
            }[d['media_type']] ==
            d['media_kind'] &&
        d['media_kind'] != null);
    return ArtistPublicMediaItem._(d['asset_id'], d['media_type'],
        d['media_kind'], d['byte_size'], d['content_sha256'], sizes != null);
  }
}

class ArtistPublicMedia {
  ArtistPublicMedia._(this.listingId, this.primaryId, this.items);
  final String listingId;
  final String? primaryId;
  final List<ArtistPublicMediaItem> items;
  ArtistPublicMediaItem? get portrait =>
      items.where((item) => item.id == primaryId).firstOrNull;

  static ArtistPublicMedia parse(dynamic value, String listingId,
      {List<String>? previewIds}) {
    final d = artistMap(value);
    artistRequire(d.length == 3 &&
        d['listing_id'] == listingId &&
        d.containsKey('primary_portrait_asset_id'));
    final items =
        artistList(d['items']).map(ArtistPublicMediaItem.parse).toList();
    final ids = items.map((item) => item.id).toSet();
    final primary = d['primary_portrait_asset_id'];
    artistRequire(items.length <= 6 &&
        ids.length == items.length &&
        (primary == null ||
            artistId(primary) &&
                items.any(
                    (item) => item.id == primary && item.kind == 'IMAGE')) &&
        (previewIds == null ||
            ids.length == previewIds.length && ids.containsAll(previewIds)));
    return ArtistPublicMedia._(listingId, primary, List.unmodifiable(items));
  }
}

void artistRequire(bool value) {
  if (!value) {
    throw const AccountError(502, 'INVALID_ARTIST_RESPONSE', uncertain: true);
  }
}

bool artistId(dynamic v) =>
    v is String &&
    RegExp(r'^[0-9a-fA-F]{8}-(?:[0-9a-fA-F]{4}-){3}[0-9a-fA-F]{12}$')
        .hasMatch(v);
bool artistHash(dynamic v) =>
    v is String && RegExp(r'^[0-9a-f]{64}$').hasMatch(v);
bool artistDate(dynamic v) => v is String && DateTime.tryParse(v) != null;
Map<String, dynamic> artistMap(dynamic v) {
  artistRequire(v is Map<String, dynamic>);
  return v as Map<String, dynamic>;
}

List<dynamic> artistList(dynamic v, {int max = 100}) {
  artistRequire(v is List && v.length <= max);
  return v as List;
}

List<String> artistStrings(dynamic v, {bool ids = false, int max = 100}) {
  final rows = artistList(v, max: max);
  artistRequire(
      rows.every((x) => x is String && x.isNotEmpty && (!ids || artistId(x))) &&
          rows.toSet().length == rows.length);
  return rows.cast<String>();
}

String artistStatus(String value) => artistStatuses[value] ?? '状态待核对';
String artistWhen(dynamic v) {
  final d = v is String ? DateTime.tryParse(v)?.toLocal() : null;
  return d == null ? '—' : d.toString().split('.').first;
}

String artistMoney(int n) =>
    '¥${n ~/ 100}.${(n % 100).toString().padLeft(2, '0')}';

class ArtistPerson {
  ArtistPerson._(this.raw);
  final Map<String, dynamic> raw;
  String get id => raw['id'];
  String get owner => raw['owner_party_id'];
  String get name => raw['display_name'];
  int get version => raw['object_version'];
  bool get adultVerified =>
      raw['current_status'] == 'ACTIVE' &&
      raw['identity_status'] == 'VERIFIED' &&
      raw['age_band'] == 'ADULT' &&
      DateTime.tryParse(raw['identity_valid_until'] ?? '')
              ?.isAfter(DateTime.now()) ==
          true;
  static ArtistPerson parse(dynamic v) {
    final d = artistMap(v);
    artistRequire(artistId(d['id']) &&
        artistId(d['owner_party_id']) &&
        d['display_name'] is String &&
        (d['display_name'] as String).isNotEmpty &&
        (d['display_name'] as String).length <= 120 &&
        ['ACTIVE', 'SUSPENDED'].contains(d['current_status']) &&
        ['UNVERIFIED', 'VERIFIED', 'REJECTED', 'DUPLICATE_PERSON']
            .contains(d['identity_status']) &&
        ['UNKNOWN', 'ADULT', 'MINOR'].contains(d['age_band']) &&
        (d['identity_valid_until'] == null ||
            artistDate(d['identity_valid_until'])) &&
        d['object_version'] is int &&
        d['object_version'] > 0);
    return ArtistPerson._(d);
  }
}

class ArtistAvatar {
  ArtistAvatar._(this.raw);
  final Map<String, dynamic> raw;
  String get id => raw['id'];
  String get name => raw['data']['display_name'];
  static ArtistAvatar parse(dynamic v, ArtistPerson person) {
    final d = artistMap(v), body = artistMap(d['data']);
    artistRequire(artistId(d['id']) &&
        d['person_id'] == person.id &&
        d['owner_party_id'] == person.owner &&
        d['object_version'] is int &&
        d['object_version'] > 0 &&
        body['artist_person_id'] == person.id &&
        body['display_name'] is String &&
        (body['display_name'] as String).isNotEmpty &&
        body['provider_asset_ref'] == null &&
        ['EMPTY', 'DELIVERED'].contains(body['archive_status']) &&
        body['long_lived_model_status'] == 'NOT_ENABLED');
    artistStrings(body['material_asset_ids'], ids: true);
    return ArtistAvatar._(d);
  }
}

class ArtistDetail {
  ArtistDetail(this.person, this.avatars, this.halo, {this.allowedActions});
  final ArtistPerson person;
  final List<ArtistAvatar> avatars;
  final int halo;
  final Set<String>? allowedActions;
  static ArtistDetail parse(dynamic v, String id) {
    final d = artistMap(v), person = ArtistPerson.parse(d['person']);
    artistRequire(person.id == id &&
        d['halo_level'] is int &&
        d['halo_level'] >= 0 &&
        d['halo_level'] <= 3);
    final rows = artistList(d['avatars'])
        .map((x) => ArtistAvatar.parse(x, person))
        .toList();
    artistRequire(rows.map((x) => x.id).toSet().length == rows.length);
    Set<String>? actions;
    if (d.containsKey('allowed_actions')) {
      final values = artistList(d['allowed_actions']);
      artistRequire(values.length <= artistActions.length &&
          values.every((v) => v is String && artistActions.containsKey(v)) &&
          values.toSet().length == values.length);
      actions = Set<String>.unmodifiable(values.cast<String>());
    }
    return ArtistDetail(person, rows, d['halo_level'], allowedActions: actions);
  }
}

const _recordStates = {
  'IDENTITY': [
    'PENDING',
    'UNKNOWN',
    'VERIFIED',
    'REJECTED',
    'DUPLICATE_PERSON'
  ],
  'CONSENT': [
    'SUBMITTED',
    'APPROVED',
    'REJECTED',
    'NEEDS_MATERIAL',
    'WITHDRAWN'
  ],
  'DELEGATION': ['ACTIVE', 'WITHDRAWN'],
  'LOOK': ['RECORDED'],
  'VOICE': ['RECORDED'],
  'HALO': ['SUBMITTED', 'APPROVED', 'REJECTED', 'NEEDS_MATERIAL', 'WITHDRAWN'],
  'APPEAL': ['SUBMITTED', 'APPROVED', 'REJECTED', 'NEEDS_MATERIAL'],
  'LISTING': [
    'SUBMITTED',
    'APPROVED',
    'REJECTED',
    'NEEDS_MATERIAL',
    'WITHDRAWN'
  ],
  'SERVICE': [
    'REQUESTED',
    'READY',
    'DELIVERED',
    'CANCELLED',
    'REFUND_REQUIRED',
    'REFUNDED',
    'FAILED'
  ],
};

class ArtistRecord {
  ArtistRecord._(this.raw);
  final Map<String, dynamic> raw;
  String get id => raw['id'];
  String get personId => raw['person_id'];
  String get kind => raw['kind'];
  String get status => raw['current_status'];
  int get version => raw['object_version'];
  String? get avatarId => raw['avatar_id'];
  Map<String, dynamic> get data => raw['data'];
  bool get canSupplement =>
      ['CONSENT', 'HALO', 'APPEAL'].contains(kind) &&
      status == 'NEEDS_MATERIAL';
  bool get canAppeal =>
      ['HALO', 'LISTING'].contains(kind) && status == 'REJECTED';
  bool get canWithdraw =>
      ['CONSENT', 'DELEGATION', 'LISTING'].contains(kind) &&
          status != 'WITHDRAWN' ||
      kind == 'HALO' &&
          data['rule_version'] == 'CONTRACT_20261029' &&
          ['SUBMITTED', 'NEEDS_MATERIAL'].contains(status);
  bool get freeService => kind == 'SERVICE' && artistFreeService(data);
  static ArtistRecord parse(dynamic v, String personId,
      {String? id, String? kind}) {
    final d = artistMap(v), body = artistMap(d['data']);
    artistRequire(artistId(d['id']) &&
        (id == null || d['id'] == id) &&
        d['person_id'] == personId &&
        artistKinds.containsKey(d['kind']) &&
        (kind == null || d['kind'] == kind) &&
        (d['avatar_id'] == null || artistId(d['avatar_id'])) &&
        (d['counterparty_id'] == null || artistId(d['counterparty_id'])) &&
        artistId(d['created_by']) &&
        _recordStates[d['kind']]!.contains(d['current_status']) &&
        d['object_version'] is int &&
        d['object_version'] > 0 &&
        artistHash(d['content_sha256']));
    if (body.containsKey('evidence_asset_ids')) {
      artistStrings(body['evidence_asset_ids'], ids: true, max: 30);
    }
    if (d['kind'] == 'CONSENT') {
      artistRequire(artistId(body['grantee_party_id']) &&
          artistDate(body['valid_from']) &&
          artistDate(body['valid_until']) &&
          body['terms'] is String);
      artistRequire(artistStrings(body['features'], max: 2).isNotEmpty &&
          (body['features'] as List).every(artistFeatures.containsKey));
      artistRequire(artistStrings(body['purposes'], max: 9).isNotEmpty &&
          (body['purposes'] as List).every(artistPurposes.containsKey));
      artistRequire((body['purposes'] as List).contains('STOCK_COMMERCIAL')
          ? rightsList(
              body['stock_commercial_uses'], commercialUses.containsKey,
              max: 3)
          : !body.containsKey('stock_commercial_uses'));
      artistStrings(body['territories'], max: 30);
    }
    if (d['kind'] == 'DELEGATION') {
      artistRequire(artistId(body['organization_party_id']) &&
          artistId(body['relation_id']) &&
          body['organization_party_id'] == d['counterparty_id'] &&
          artistDate(body['valid_from']) &&
          artistDate(body['valid_until']));
      artistRequire(artistStrings(body['actions'], max: 7).isNotEmpty &&
          (body['actions'] as List).every(artistActions.containsKey));
    }
    if (['LOOK', 'VOICE'].contains(d['kind'])) {
      artistRequire(artistId(d['avatar_id']) &&
          artistId(body['consent_id']) &&
          body['display_name'] is String &&
          body['revision'] is int &&
          body['revision'] > 0 &&
          (body['previous_version_id'] == null ||
              artistId(body['previous_version_id'])));
      artistStrings(body['material_asset_ids'], ids: true, max: 30);
    }
    if (d['kind'] == 'HALO') {
      artistRequire([1, 2, 3].contains(body['level']) &&
          body['ownership_promise'] == true);
      if (body['certification_materials'] != null) {
        artistCertificationMaterials(body['certification_materials']);
      }
      artistRequire(body['rule_version'] != 'CONTRACT_20261029' ||
          body['level'] == 2 && body['certification_materials'] != null);
      artistRequire(d['current_status'] != 'WITHDRAWN' ||
          body['rule_version'] == 'CONTRACT_20261029');
      for (final item in body['supplements'] ?? []) {
        for (final key in [
          'certification_materials',
          'previous_certification_materials'
        ]) {
          if (item[key] != null) artistCertificationMaterials(item[key]);
        }
      }
    }
    if (d['kind'] == 'SERVICE') {
      artistServiceSpec(body['specification']);
      final free = artistFreeService(body);
      artistRequire(artistServiceKinds.containsKey(body['kind']) &&
          body['specification']['service']['kind'] == body['kind'] &&
          (free
              ? body['spec_id'] == null
              : artistId(body['spec_id']) &&
                  body['payment_requirement'] == null) &&
          body['price_minor'] is int &&
          body['price_minor'] >= (free ? 0 : 1) &&
          body['currency'] == 'CNY' &&
          body['renewal_reminder'] is bool &&
          body['auto_debit_enabled'] == false &&
          body['attempts'] is int &&
          body['attempts'] >= 0);
      artistRequire(body['kind'] == 'HALO_REVIEW'
          ? d['avatar_id'] == null && body['renewal_reminder'] == false
          : artistId(d['avatar_id']));
      if (free) {
        artistRequire(body['renewal_reminder'] == false &&
            body['refund'] == null &&
            d['order'] == null &&
            !['REQUESTED', 'REFUND_REQUIRED', 'REFUNDED']
                .contains(d['current_status']));
        if (body['hosting_period'] != null) {
          final h = artistMap(body['hosting_period']);
          artistRequire(body['kind'] == 'AVATAR_HOSTING' &&
              artistDate(h['valid_from']) &&
              h['valid_until'] == null &&
              h['perpetual'] == true);
        }
      } else {
        artistRequire(d['current_status'] != 'FAILED');
        if (body['hosting_period'] != null) {
          final h = artistMap(body['hosting_period']);
          artistRequire(artistDate(h['valid_from']) &&
              artistDate(h['valid_until']) &&
              h['perpetual'] != true);
        }
      }
      if (d.containsKey('order') && d['order'] != null) {
        final order = artistMap(d['order']),
            financial = artistMap(order['financial']);
        artistRequire(
            artistId(order['id']) && order['current_status'] is String);
        for (final key in ['received_minor', 'refunded_minor', 'net_minor']) {
          artistRequire(financial[key] is int && financial[key] >= 0);
        }
      }
    }
    if (d['kind'] == 'LISTING') {
      artistRequire(body['display_name'] is String &&
          body['city'] is String &&
          body['introduction'] is String &&
          body['audition_public'] is bool &&
          artistId(body['consent_id']) &&
          artistId(body['look_version_id']) &&
          (body['voice_version_id'] == null ||
              artistId(body['voice_version_id'])));
      artistStrings(body['tags'], max: 15);
      final previews =
          artistStrings(body['preview_asset_ids'], ids: true, max: 6);
      artistRequire(body['primary_portrait_asset_id'] == null ||
          artistId(body['primary_portrait_asset_id']) &&
              previews.contains(body['primary_portrait_asset_id']));
    }
    return ArtistRecord._(d);
  }
}

bool artistFreeService(Map<String, dynamic> d) =>
    d['payment_requirement'] == 'NONE' &&
    d['price_minor'] == 0 &&
    d['spec_id'] == null &&
    d['specification']?['service']?['rule_version'] == 'CONTRACT_20261029' &&
    d['specification']?['service']?['failure_policy'] == 'NO_CASH_REFUND' &&
    ['AVATAR_CREATION', 'AVATAR_HOSTING'].contains(d['kind']);
void artistCertificationMaterials(dynamic value) {
  final d = artistMap(value);
  artistRequire(d.length == 5 && artistId(d['model_card_asset_id']));
  for (final k in ['lifestyle_asset_ids', 'full_body_asset_ids']) {
    artistRequire(artistStrings(d[k], ids: true, max: 10).isNotEmpty);
  }
  for (final k in ['personal_introduction', 'resume']) {
    artistRequire(d[k] is String &&
        d[k].trim().isNotEmpty &&
        d[k].runes.length <= (k == 'resume' ? 8000 : 2000));
  }
}

void artistServiceSpec(dynamic value) {
  final d = artistMap(value), s = artistMap(d['service']);
  final free = s['rule_version'] == 'CONTRACT_20261029' &&
      s['failure_policy'] == 'NO_CASH_REFUND';
  artistRequire(d['version'] is String &&
      d['service_tier'] is String &&
      d['terms'] is String &&
      artistServiceKinds.containsKey(s['kind']) &&
      {
            'AVATAR_CREATION': free ? 'AVATAR' : 'PERSON_FIRST',
            'AVATAR_HOSTING': free ? 'AVATAR_PERPETUAL' : 'AVATAR_MONTH',
            'HALO_REVIEW': 'HALO_APPLICATION'
          }[s['kind']] ==
          s['unit'] &&
      s['retry_limit'] is int &&
      s['retry_limit'] >= 0 &&
      s['retry_limit'] <= 100 &&
      s['rule_version'] is String &&
      s['source_ref'] is String &&
      (s['failure_policy'] == 'REFUND_UNDELIVERED' ||
          s['rule_version'] == 'CONTRACT_20261029' &&
              (s['kind'] == 'HALO_REVIEW'
                  ? s['failure_policy'] == 'REVIEW_FEE_NON_REFUNDABLE'
                  : free)));
  artistRequire(s['kind'] == 'AVATAR_HOSTING' && !free
      ? s['hosting_months'] is int && s['hosting_months'] >= 1
      : s['hosting_months'] == null);
  artistRequire(s['kind'] == 'HALO_REVIEW'
      ? [2, 3].contains(s['halo_level'])
      : s['halo_level'] == null);
  if (free) artistRequire(s['retry_limit'] == 0);
  artistRequire(artistStrings(d['deliverables'], max: 30).isNotEmpty);
}

class ArtistServices {
  ArtistServices(this.raw, this.offers);
  final Map<String, dynamic> raw;
  final List<Map<String, dynamic>> offers;
  List<Map<String, dynamic>> get freeOffers =>
      List<Map<String, dynamic>>.from(raw['offers']['free_services'] ?? []);
  static ArtistServices parse(dynamic v) {
    final d = artistMap(v);
    for (final key in ['identity', 'long_lived_model']) {
      final s = artistMap(d[key]);
      artistRequire(
          ['NOT_ENABLED', 'SERVICE_READY'].contains(s['current_status']) &&
              (s['reason_code'] == null || s['reason_code'] is String));
    }
    final offers = artistMap(d['offers']);
    artistRequire(
        ['NOT_ENABLED', 'CONFIGURED'].contains(offers['current_status']));
    final rows = artistList(offers['items']).map(artistMap).toList();
    for (final r in rows) {
      artistServiceSpec(r['specification']);
      artistRequire(artistId(r['spec_id']) &&
          artistId(r['merchant_party_id']) &&
          r['title'] is String &&
          r['price_minor'] is int &&
          r['price_minor'] > 0 &&
          r['currency'] == 'CNY' &&
          artistMap(r['product_profile'])['type'] ==
              r['specification']['service']['kind']);
    }
    artistRequire(rows.map((x) => x['spec_id']).toSet().length == rows.length);
    artistRequire(offers['contract_policy'] == null ||
        ['LEGACY_COMPATIBLE', 'CONTRACT_20261029']
            .contains(offers['contract_policy']));
    final freeOffers = artistList(offers['free_services'] ?? []);
    final kinds = <String>{};
    for (final value in freeOffers) {
      final r = artistMap(value);
      artistServiceSpec(r['specification']);
      artistRequire(offers['current_status'] == 'CONFIGURED' &&
          offers['contract_policy'] == 'CONTRACT_20261029' &&
          r['payment_requirement'] == 'NONE' &&
          r['price_minor'] == 0 &&
          r['currency'] == 'CNY' &&
          ['AVATAR_CREATION', 'AVATAR_HOSTING'].contains(r['kind']) &&
          r['specification']['service']['kind'] == r['kind'] &&
          r['specification']['service']['failure_policy'] == 'NO_CASH_REFUND' &&
          kinds.add(r['kind']));
    }
    return ArtistServices(d, rows);
  }
}

class ArtistPage<T> {
  ArtistPage(this.items, this.cursor);
  final List<T> items;
  final String? cursor;
}

String publicArtistReadError(AccountError error) => switch (error.code) {
      'ARTIST_CONSENT_REQUIRED' => '公开授权已失效，这份资料暂不可查看。',
      _ => switch (error.status) {
          404 || 410 => '这份资料当前未公开，可能已下架。',
          0 => '网络连接失败，请检查网络后重试。',
          >= 500 => '暂时无法加载公开资料，请稍后重试。',
          _ => artistError(error),
        },
    };

String artistError(AccountError e, {bool writing = false}) => switch (e.code) {
      'CONTEXT_CHANGED' => '办事身份已变化，请重新打开本页。',
      'MINOR_OPERATION_RESTRICTED' => '儿童实际处理暂未开放，请勿上传儿童素材。',
      'ARTIST_CONTRACT_NOT_ENABLED' => '新版服务尚未统一启用，请稍后重试，不改购旧收费服务。',
      'ARTIST_CONTRACT_VERSION_MISMATCH' => '服务规则版本已变化，请重新读取目录。',
      'ARTIST_SERVICE_IS_FREE' => '此项现为免费服务，请刷新目录并选择免费申请。',
      'ARTIST_CONTRACT_SPEC_REQUIRED' => '这份旧审核规格不适用于新版申请，请核对已审核的新规格。',
      'HALO_CLASSIFIED_MATERIALS_REQUIRED' => '请分别补齐模卡、生活照、全身照、个人简介和文字简历。',
      'HALO_MATERIAL_MEDIA_TYPE_INVALID' =>
        '请核对模卡和照片格式；模卡接受PNG、JPEG或PDF，照片接受PNG或JPEG。',
      'PRIVATE_MATERIAL_NOT_READY' => '文件不可用或不属于本人，请核对原上传记录。',
      'HALO_REVIEW_FEE_NON_REFUNDABLE' => '这笔新版人工审核费不支持常规退款；有异议可联系平台反馈。',
      'ARTIST_EXISTING_SERVICE_REQUIRES_RESOLUTION' =>
        '此数字人已有待履行的历史创建服务，请先在服务记录中处理原单。',
      'FREE_HOSTING_RENEWAL_NOT_REQUIRED' => '此项托管永久免费，无需续费或续费提醒。',
      'FREE_ARCHIVE_FACE_VOICE_REQUIRED' => '请先补齐本数字人的形象和声音档案，再登记交付。',
      'FREE_ARCHIVE_MEDIA_TYPE_REQUIRED' => '请核对基础档案包含形象图片和声音文件。',
      'HALO_VERIFIED_METRICS_NOT_AVAILABLE' => 'L3所需真实业务事实尚未具备，当前不能申请。',
      'ARTIST_IDENTITY_REQUIRED' || 'ARTIST_AGE_REQUIRED' => '请先完成有效的成人实名核验。',
      'ARTIST_PERSONAL_CONFIRMATION_REQUIRED' => '这一步需要真人本人在个人身份下办理。',
      'ARTIST_DELEGATION_REQUIRED' => '当前机构未获本人的有效委托，无法代办。',
      'ARTIST_SERVICE_PAYMENT_REQUIRED' ||
      'HALO_PAID_REVIEW_REQUIRED' =>
        '请先核对对应服务的原订单和实际收款，不能用付款意向代替。',
      'ARTIST_HOSTING_REQUIRED' => '该数字人的有效托管条件尚未满足。',
      'HALO_FACE_VOICE_CONSENT_REQUIRED' => '需要核对本人分别作出的形象和声音同意。',
      'PENDING_OPERATION_CHANGED' => '上次操作结果待核对，请先恢复原请求。',
      'ASSET_UPLOAD_RECONCILIATION_REQUIRED' ||
      'UPLOAD_RECONCILIATION_REQUIRED' =>
        '存储结果需平台核对。请保留原上传，暂勿更换文件或再次上传。',
      'INVALID_ARTIST_RESPONSE' ||
      'PRIVATE_CONTENT_MISMATCH' =>
        writing && e.uncertain
            ? '操作结果尚未确认，请恢复同一请求核对。'
            : '返回资料无法核对，未采用本次内容。请重新读取。',
      _ => e.status == 412
          ? '记录已更新。本页输入已保留，请先读取当前版本核对。'
          : [401, 403, 404].contains(e.status)
              ? '当前账号无法查看这份资料，私有内容已清空。请核对账号与委托。'
              : writing && e.uncertain
                  ? '操作结果尚未确认，请恢复同一请求核对。'
                  : !writing && (e.status == 0 || e.status >= 500)
                      ? '暂时无法读取艺人资料，请检查网络后重新读取。重读不会重复提交业务。'
                      : '这一步未能完成，请检查资料和当前状态后重新读取。',
    };
