import '../phase3/phase3_api.dart';
import '../phase3/phase3_transfer_widget.dart';
import '../rights/rights_models.dart';
import 'dart:async';
import 'package:flutter/material.dart';
import '../account/account_api.dart';
import '../account/account_session.dart';
import '../account/account_theme.dart';
import '../account/app_visual.dart';
import '../contracts/contract_text.dart';
import '../gigs/gig_api.dart';
import '../gigs/gig_models.dart';
import '../licensing/license_models.dart' show licenseCountries;
import '../supply/supply_widgets.dart' show shortSupplyId, supplyNote;
import '../stock/v5_support.dart' show v5DateField;
import '../trade/trade_widgets.dart';
import 'artists_api.dart';
import 'artists_files.dart';
import 'artists_models.dart';
import 'artists_widgets.dart';

const _titles = {
  'PERSON': '建立本人真人档案',
  'AVATAR': '建立数字人档案',
  'IDENTITY': '核对实名服务结果',
  'CONSENT': '明确这次本人同意',
  'DELEGATION': '本人确认机构委托',
  'VARIANT': '保存造型与声音版本',
  'HALO': '申请认证',
  'LISTING': '申请公开展示',
  'SERVICE': '选择创建与托管服务',
  'SUPPLEMENT': '补齐原申请材料',
  'APPEAL': '对原裁决提交异议',
  'WITHDRAW': '撤回本份同意或委托',
  'CANCEL': '取消本服务请求',
  'REMINDER': '设置续托管提醒',
  'SYNC': '核对服务与原订单',
};

class ArtistFormPage extends StatelessWidget {
  const ArtistFormPage(
      {super.key,
      required this.mode,
      this.personId,
      this.avatarId,
      this.recordId});
  final String mode;
  final String? personId, avatarId, recordId;
  @override
  Widget build(BuildContext c) => ArtistsGate(
      builder: (s) => _ArtistForm(
          session: s,
          mode: mode,
          personId: personId,
          avatarId: avatarId,
          recordId: recordId));
}

class _ArtistForm extends StatefulWidget {
  const _ArtistForm(
      {required this.session,
      required this.mode,
      this.personId,
      this.avatarId,
      this.recordId});
  final AccountSession session;
  final String mode;
  final String? personId, avatarId, recordId;
  @override
  State<_ArtistForm> createState() => _ArtistFormState();
}

class _ArtistFormState extends State<_ArtistForm> {
  late final api = ArtistsApi(widget.session);
  final fields = <String, TextEditingController>{};
  ArtistDetail? detail;
  ArtistRecord? record, latest;
  ArtistServices? services;
  Set<String> actions = {};
  final consents = <ArtistRecord>[],
      looks = <ArtistRecord>[],
      voices = <ArtistRecord>[],
      serviceRecords = <ArtistRecord>[],
      relations = <GigRecord>[];
  final relationNames = <String, String>{};
  final features = <String>{},
      purposes = <String>{},
      delegated = <String>{},
      selectedCommercialUses = <String>{};
  List<String> files = [];
  final classifiedFiles = <String, List<String>>{
    'model_card_asset_id': [],
    'lifestyle_asset_ids': [],
    'full_body_asset_ids': []
  };
  bool replaceMaterials = false;
  String? uploadingCategory;
  Map<String, dynamic>? get freeOffer => services?.freeOffers
      .where((r) => offer == 'free:${r['kind']}')
      .firstOrNull;
  bool get classified =>
      mode == 'HALO' &&
          halo == 2 &&
          serviceRecords
                  .where((r) => r.id == serviceId)
                  .firstOrNull
                  ?.data['specification']['service']['rule_version'] ==
              'CONTRACT_20261029' ||
      mode == 'SUPPLEMENT' &&
          replaceMaterials &&
          record?.data['rule_version'] == 'CONTRACT_20261029';
  final portraitOptions = <String, String>{};
  final listingOptions = <String, ({String label, bool generated})>{};
  final importedListingFiles = <String, bool>{};
  String? suggestedListingPortrait;
  bool listingOptionsRead = false;
  String? listingChoicesConsent;

  String? primaryPortrait, portraitError;
  int portraitRead = 0;
  bool portraitBusy = false;
  String? avatar,
      consent,
      previous,
      look,
      voice,
      offer,
      relation,
      serviceId,
      error,
      notice;
  String variantKind = 'LOOK';
  int halo = 1;
  bool busy = true,
      fileBusy = false,
      dirty = false,
      promise = false,
      reminder = false,
      audition = false,
      conflict = false;
  String get mode => widget.mode;
  bool get self => detail?.person.owner == widget.session.partyId;
  bool get personal => widget.session.party?['kind'] == 'PERSON';
  bool get operational => [
        'SUPPLEMENT',
        'APPEAL',
        'WITHDRAW',
        'CANCEL',
        'REMINDER',
        'SYNC'
      ].contains(mode);
  bool get versioned =>
      ['SUPPLEMENT', 'WITHDRAW', 'CANCEL', 'REMINDER'].contains(mode);
  String get path {
    if (mode == 'PERSON') return '${ArtistsApi.base}/people';
    final p = api.personPath(widget.personId ?? '');
    if (operational) {
      final type = ['CANCEL', 'REMINDER', 'SYNC'].contains(mode)
          ? 'services'
          : 'records';
      final suffix = {
        'SUPPLEMENT': 'supplements',
        'APPEAL': 'appeals',
        'WITHDRAW': 'withdrawals',
        'CANCEL': 'cancel',
        'REMINDER': 'reminder',
        'SYNC': 'sync'
      }[mode];
      return '$p/$type/${widget.recordId}/$suffix';
    }
    if (mode == 'SERVICE' && freeOffer != null) return '$p/free-services';
    return '$p/${{
      'AVATAR': 'avatars',
      'IDENTITY': 'identity',
      'CONSENT': 'consents',
      'DELEGATION': 'delegations',
      'VARIANT': 'variants',
      'HALO': 'halos',
      'LISTING': 'listings',
      'SERVICE': 'services'
    }[mode]}';
  }

  String get purpose => ['VARIANT', 'LISTING'].contains(mode)
      ? 'AVATAR_MATERIAL'
      : ['CONSENT', 'DELEGATION'].contains(mode)
          ? 'CONSENT_EVIDENCE'
          : 'REVIEW_EVIDENCE';
  Map<String, dynamic>? get pending =>
      _titles.containsKey(mode) ? api.pending(path) : null;
  bool get unresolvedFile {
    final person = detail?.person;
    if (person == null) return false;
    try {
      return api.pending('${api.personPath(person.id)}/assets') != null;
    } on AccountError {
      // The picker can finish after the form's identity has been revoked.
      return false;
    }
  }

  bool get locked =>
      busy || fileBusy || portraitBusy || pending != null || unresolvedFile;
  bool get enabled => !locked && !conflict && allowed;
  bool get allowed {
    if (!_titles.containsKey(mode)) return false;
    if (mode == 'PERSON') return personal;
    if (detail == null) return false;
    if ([
          'IDENTITY',
          'CONSENT',
          'DELEGATION',
          'HALO',
          'SERVICE',
          ...['SUPPLEMENT', 'APPEAL', 'WITHDRAW', 'CANCEL', 'REMINDER', 'SYNC']
        ].contains(mode) &&
        !self) {
      return false;
    }
    if (mode == 'AVATAR' && !actions.contains('MANAGE_AVATARS')) {
      return false;
    }
    if (mode == 'VARIANT' && !actions.contains('MANAGE_MATERIALS'))
      return false;
    if (mode == 'LISTING' && !actions.contains('SUBMIT_LISTING')) return false;
    if ([
          'AVATAR',
          'CONSENT',
          'DELEGATION',
          'VARIANT',
          'HALO',
          'LISTING',
          'SERVICE',
          'SUPPLEMENT'
        ].contains(mode) &&
        !detail!.person.adultVerified) {
      return false;
    }
    if (mode == 'IDENTITY' &&
        (services?.raw['identity']['current_status'] != 'SERVICE_READY' ||
            detail!.person.raw['age_band'] == 'MINOR')) {
      return false;
    }
    if (mode == 'SUPPLEMENT' && record?.canSupplement != true) return false;
    if (mode == 'APPEAL' && record?.canAppeal != true) return false;
    if (mode == 'WITHDRAW' && record?.canWithdraw != true) return false;
    if (mode == 'REMINDER' &&
        (record?.data['kind'] != 'AVATAR_HOSTING' ||
            record?.freeService == true)) {
      return false;
    }
    if (mode == 'CANCEL' &&
        (record == null ||
            record!.freeService ||
            ['DELIVERED', 'REFUNDED', 'CANCELLED'].contains(record!.status))) {
      return false;
    }
    return true;
  }

  TextEditingController controller(String key) =>
      fields.putIfAbsent(key, () => TextEditingController());
  @override
  void initState() {
    super.initState();
    avatar = widget.avatarId;
    load();
  }

  @override
  void dispose() {
    portraitRead++;
    for (final c in fields.values) {
      c.dispose();
    }
    super.dispose();
  }

  Future<void> load() async {
    try {
      if (!_titles.containsKey(mode)) {
        throw const AccountError(400, 'INVALID_KIND');
      }
      if (mode != 'PERSON') {
        final d = await api.person(widget.personId ?? ''),
            a = await api.actions(d);
        detail = d;
        actions = a;
        if (mode == 'VARIANT' && avatar == null && d.avatars.length == 1) {
          avatar = d.avatars.single.id;
        }
        if (widget.avatarId != null) {
          artistRequire(d.avatars.any((v) => v.id == widget.avatarId));
        }
        if (operational) {
          record = await api.record(d.person.id, widget.recordId ?? '',
              service: ['CANCEL', 'REMINDER', 'SYNC'].contains(mode));
          reminder = record!.data['renewal_reminder'] == true;
        }
        if (['IDENTITY', 'SERVICE'].contains(mode)) {
          services = await api.services();
        }
        if (['VARIANT', 'LISTING'].contains(mode)) {
          looks.addAll(await api.allRecords(d.person.id, 'LOOK'));
          voices.addAll(await api.allRecords(d.person.id, 'VOICE'));
          if (self) {
            consents.addAll(await api.allRecords(d.person.id, 'CONSENT'));
          }
        }
        if (mode == 'HALO') {
          serviceRecords.addAll(await api.allRecords(d.person.id, 'SERVICE'));
        }
        if (mode == 'DELEGATION') {
          final now = DateTime.now();
          relations.addAll((await GigApi(widget.session).all('RELATION')).where(
              (r) =>
                  r.status == 'ACTIVE' &&
                  r.counterparty == d.person.owner &&
                  DateTime.tryParse(r.data['valid_from'] ?? '')?.isAfter(now) ==
                      false &&
                  DateTime.tryParse(r.data['valid_until'] ?? '')
                          ?.isAfter(now) ==
                      true));
        }
        if (mode == 'DELEGATION') {
          for (final r in relations) {
            final names = await GigApi(widget.session).relationNames(r);
            relationNames[r.id] = names[r.owner] ?? '机构名称暂不可读';
          }
        }
        if (mounted) {
          controller('grantee').text = d.person.owner;
        }
      }
    } on AccountError catch (e) {
      error = artistError(e);
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  void change(VoidCallback fn) => setState(() {
        fn();
        dirty = true;
        notice = null;
      });

  void clearListingChoices() {
    if (importedListingFiles.isNotEmpty) {
      files =
          files.where((id) => !importedListingFiles.containsKey(id)).toList();
    }
    importedListingFiles.clear();
    pruneListingPortrait();
    listingOptions.clear();
    listingOptionsRead = false;
    listingChoicesConsent = null;
    suggestedListingPortrait = null;
  }

  void pruneListingPortrait() {
    portraitOptions.removeWhere((id, _) => !files.contains(id));
    if (!files.contains(primaryPortrait)) primaryPortrait = null;
  }

  Future<void> readListingChoices() async {
    final person = detail?.person, chosenAvatar = avatar;
    final chosenConsent = self ? consent : controller('consent').text.trim();
    if (!enabled ||
        person == null ||
        chosenAvatar == null ||
        chosenConsent == null ||
        chosenConsent.isEmpty) {
      return;
    }
    final scoped = Phase3Api(widget.session);
    final ticket = ++portraitRead;
    final endpoint = Phase3Api.artist(person.id, chosenAvatar);
    setState(() {
      portraitBusy = true;
      portraitError = null;
      listingOptionsRead = false;
      listingOptions.clear();
    });
    try {
      final grant = await api.record(person.id, phase3Id(chosenConsent));
      final now = DateTime.now();
      if (grant.kind != 'CONSENT' ||
          grant.status != 'APPROVED' ||
          grant.avatarId != chosenAvatar ||
          grant.data['grantee_party_id'] != person.owner ||
          !(grant.data['features'] as List).contains('FACE') ||
          !(grant.data['purposes'] as List).contains('PUBLIC_DISPLAY') ||
          DateTime.parse(grant.data['valid_from']).isAfter(now) ||
          !DateTime.parse(grant.data['valid_until']).isAfter(now)) {
        throw const AccountError(403, 'PUBLIC_DISPLAY_CONSENT_REQUIRED');
      }

      final candidates = <String, ({String label, bool generated})>{};
      String? cursor;
      do {
        final page =
            await scoped.read('$endpoint/card-imports', cursor: cursor);
        for (final card in (page['items'] as List).map(phase3Map)) {
          if (card['status'] != 'APPROVED') continue;
          final material = phase3Map(card['material']);
          final photos = List<String>.from(material['photo_asset_ids']);
          for (final (index, id) in photos.indexed) {
            candidates[id] = (label: '已审核模卡图片 ${index + 1}', generated: false);
          }
          if (material['display_video_asset_id'] case final String id) {
            candidates[id] = (label: '已审核模卡短片', generated: false);
          }
        }
        final next = page['next_cursor'] as String?;
        if (next != null && cursor != null && next.compareTo(cursor) <= 0) {
          throw const AccountError(200, 'INVALID_RESPONSE');
        }
        cursor = next;
      } while (cursor != null);
      final portraits = await scoped.read('$endpoint/portraits');
      if (portraits['status'] == 'DELIVERED' &&
          portraits['person_id'] == person.id &&
          portraits['avatar_id'] == chosenAvatar) {
        for (final slot in (portraits['slots'] as List).map(phase3Map)) {
          final title = phase3Positions[slot['position']];
          final id = slot['candidate_asset_id'];
          if (slot['state'] != 'APPROVED' || id is! String || title == null)
            continue;
          final suggested =
              id == portraits['suggested_cover_asset_id'] ? '（私有建议封面）' : '';
          candidates[id] =
              (label: 'AI 定妆照原图 · $title$suggested', generated: true);
        }
      }
      for (final id in candidates.keys.toList()) {
        if (!mounted || ticket != portraitRead || !scoped.current) return;
        try {
          final asset = await api.asset(id, person, purpose: 'AVATAR_MATERIAL');
          if (!const ['image/jpeg', 'image/png', 'video/mp4']
                  .contains(asset['media_type']) ||
              (asset['byte_size'] as int) > 8 * 1024 * 1024) {
            candidates.remove(id);
          }
        } on AccountError catch (error) {
          if (![403, 404, 409].contains(error.status)) rethrow;
          candidates.remove(id);
        }
      }
      if (!mounted ||
          ticket != portraitRead ||
          !scoped.current ||
          (self ? consent : controller('consent').text.trim()) !=
              chosenConsent) {
        return;
      }
      setState(() {
        files = files
            .where((id) =>
                !importedListingFiles.containsKey(id) ||
                candidates.containsKey(id))
            .toList();
        importedListingFiles
            .removeWhere((id, _) => !candidates.containsKey(id));
        pruneListingPortrait();
        listingOptions.addAll(candidates);
        final suggested = portraits['suggested_cover_asset_id'];
        suggestedListingPortrait =
            suggested is String && candidates[suggested]?.generated == true
                ? suggested
                : null;
        listingChoicesConsent = chosenConsent;
        listingOptionsRead = true;
      });
    } on AccountError catch (e) {
      if (mounted && ticket == portraitRead && scoped.current) {
        setState(() {
          clearListingChoices();
          portraitError = '可选展示材料读取未完成：${artistError(e)}';
        });
      }
    } finally {
      if (mounted && ticket == portraitRead)
        setState(() => portraitBusy = false);
    }
  }

  void addListingFile(String id) {
    final option = listingOptions[id];
    if (!enabled ||
        option == null ||
        files.length >= 6 ||
        files.contains(id) ||
        listingChoicesConsent !=
            (self ? consent : controller('consent').text.trim())) {
      return;
    }
    final desired =
        primaryPortrait ?? (id == suggestedListingPortrait ? id : null);
    change(() {
      importedListingFiles[id] = option.generated;
      files = [...files, id];
      clearPortrait();
    });
    unawaited(readPortraitOptions(preferred: desired));
  }

  void clearPortrait() {
    portraitRead++;
    primaryPortrait = null;
    portraitOptions.clear();
    portraitBusy = false;
    portraitError = null;
  }

  Future<void> readPortraitOptions({String? preferred}) async {
    if (mode != 'LISTING' ||
        detail == null ||
        !(self || actions.contains('MANAGE_MATERIALS'))) {
      return;
    }
    final ticket = ++portraitRead, selected = List<String>.of(files);
    setState(() {
      portraitBusy = selected.isNotEmpty;
      primaryPortrait = null;
      portraitOptions.clear();
      portraitError = null;
    });
    try {
      final metadata = await Future.wait(selected.map(
          (id) => api.asset(id, detail!.person, purpose: 'AVATAR_MATERIAL')));
      if (!mounted || ticket != portraitRead) return;
      for (var i = 0; i < metadata.length; i++) {
        final type = metadata[i]['media_type'];
        if (type == 'image/jpeg' || type == 'image/png') {
          portraitOptions[selected[i]] =
              '预览 ${i + 1} · ${type == 'image/png' ? 'PNG' : 'JPEG'} · ${shortSupplyId(selected[i])}';
        }
      }
      if (preferred != null && portraitOptions.containsKey(preferred)) {
        primaryPortrait = preferred;
      }
    } on AccountError catch (e) {
      if (mounted && ticket == portraitRead) {
        portraitError = '主肖像选项核对未完成：${artistError(e)}';
      }
    } finally {
      if (mounted && ticket == portraitRead) {
        setState(() => portraitBusy = false);
      }
    }
  }

  String input(String key, String label,
      {bool required = true, int max = 8000}) {
    final v = controller(key).text.trim();
    if (required && v.isEmpty) throw FormatException('请填写$label。');
    if (v.runes.length > max) throw FormatException('$label超出长度限制。');
    return v;
  }

  String idInput(String key, String label) {
    final v = input(key, label);
    if (!artistId(v)) throw FormatException('请核对$label的有效编号。');
    return v;
  }

  String instant(String key, String label) {
    final d = DateTime.tryParse(input(key, label));
    if (d == null) throw FormatException('请填写有效的$label，格式如2026-10-21 09:00。');
    return d.toUtc().toIso8601String();
  }

  List<String> parts(String key, String label, {bool ids = false}) {
    final v = input(key, label)
        .split(RegExp(r'[,，\n]'))
        .map((x) => x.trim())
        .where((x) => x.isNotEmpty)
        .toSet()
        .toList();
    if (v.isEmpty || ids && v.any((x) => !artistId(x))) {
      throw FormatException('请核对$label。');
    }
    return v;
  }

  String chosen(String? v, String label) {
    if (v == null || v.isEmpty) throw FormatException('请选择$label。');
    return v;
  }

  List<String> get materialFiles => actions.contains('MANAGE_MATERIALS') || self
      ? files
      : parts('existingMaterials', '本人已提供的材料编号', ids: true);
  Map<String, dynamic> period() {
    final from = instant('from', '开始时间'), until = instant('until', '截止时间');
    if (from.compareTo(until) >= 0) {
      throw const FormatException('截止时间必须晚于开始时间。');
    }
    return {'valid_from': from, 'valid_until': until};
  }

  Map<String, dynamic> body() {
    final a = avatar;
    Map<String, dynamic> value;
    switch (mode) {
      case 'PERSON':
      case 'AVATAR':
        value = {'display_name': input('name', '名称')};
        break;
      case 'IDENTITY':
        value = {
          'session_ref': const bool.fromEnvironment('CLIENT_TEST_ONLY')
              ? 'synthetic:interactive'
              : input('session', '实名服务会话引用')
        };
        break;
      case 'CONSENT':
        if (features.isEmpty ||
            purposes.isEmpty ||
            purposes.length > 9 ||
            purposes.contains('STOCK_COMMERCIAL') &&
                selectedCommercialUses.isEmpty ||
            files.isEmpty ||
            purposes.contains('LONG_LIVED_MODEL')) {
          throw const FormatException('请明确形象或声音、具体用途及商用范围，并上传本人同意证据。');
        }
        value = {
          'avatar_id': chosen(a, '具体数字人'),
          'consent': {
            'features': features.toList(),
            'purposes': purposes.toList(),
            if (purposes.contains('STOCK_COMMERCIAL'))
              'stock_commercial_uses': selectedCommercialUses.toList(),
            'grantee_party_id': idInput('grantee', '使用方主体'),
            'territories': parts('territories', '适用地区'),
            ...period(),
            'terms': input('terms', '本人同意条款'),
            'evidence_asset_ids': files
          }
        };
        break;
      case 'DELEGATION':
        final r = relations.where((r) => r.id == relation).firstOrNull;
        if (r == null || delegated.isEmpty || files.isEmpty) {
          throw const FormatException('请选择已接受的合作关系、委托事项，并上传委托证据。');
        }
        value = {
          'delegation': {
            'organization_party_id': r.owner,
            'relation_id': r.id,
            'actions': delegated.toList(),
            ...period(),
            'evidence_asset_ids': files,
            'terms': input('terms', '委托约定')
          }
        };
        break;
      case 'VARIANT':
        final materials = materialFiles;
        if (materials.isEmpty) throw const FormatException('请提供本版的私人材料。');
        value = {
          'avatar_id': chosen(a, '具体数字人'),
          'kind': variantKind,
          'variant': {
            'previous_version_id': previous,
            'display_name': input('name', '版本名称'),
            'material_asset_ids': materials,
            'consent_id': self
                ? chosen(variantConsentId, '有效本人同意')
                : idInput('consent', '本人提供的同意记录')
          }
        };
        break;
      case 'HALO':
        if (!promise || files.isEmpty) {
          throw const FormatException('请确认本人权属承诺，并上传认证材料。');
        }
        value = {
          'level': halo,
          'ownership_promise': true,
          'evidence_asset_ids': files,
          if (classified) 'certification_materials': classifiedBody(),
          if (halo == 2) 'service_id': chosen(serviceId, '同一笔L2审核服务')
        };
        break;
      case 'LISTING':
        final materials = materialFiles;
        if (materials.isEmpty) throw const FormatException('请选择最多六份指定公开预览。');
        if (materials.length > 6) throw const FormatException('公开预览最多六份。');
        if (materials.any(importedListingFiles.containsKey) &&
            listingChoicesConsent !=
                (self ? consent : controller('consent').text.trim())) {
          throw const FormatException('公开同意已变更，请重新核对已选展示材料。');
        }
        if (primaryPortrait != null &&
            (!materials.contains(primaryPortrait) ||
                !portraitOptions.containsKey(primaryPortrait))) {
          throw const FormatException('请重新核对本次预览中的主肖像。');
        }
        final tags = parts('tags', '标签');
        const aiTag = 'AI 生成定妆照';
        if (materials.any((id) => importedListingFiles[id] == true) &&
            !tags.contains(aiTag)) {
          tags.add(aiTag);
        }
        if (tags.length > 15) throw const FormatException('公开标签最多十五个。');
        value = {
          'avatar_id': chosen(a, '具体数字人'),
          'listing': {
            'display_name': input('name', '公开名称'),
            'city': input('city', '城市'),
            'introduction': input('intro', '公开介绍'),
            'tags': tags,
            'consent_id': self
                ? chosen(consent, '有效公开展示同意')
                : idInput('consent', '本人提供的公开展示同意'),
            'look_version_id': chosen(look, '造型版本'),
            'voice_version_id': voice,
            'audition_public': audition,
            'preview_asset_ids': materials,
            'primary_portrait_asset_id': primaryPortrait
          }
        };
        break;
      case 'SERVICE':
        if (freeOffer != null) {
          value = {
            'avatar_id': chosen(a, '具体数字人'),
            'kind': freeOffer!['kind'],
            'rule_version': 'CONTRACT_20261029'
          };
          break;
        }
        final o =
            services?.offers.where((r) => r['spec_id'] == offer).firstOrNull;
        if (o == null || o['specification']['service']['halo_level'] == 3) {
          throw const FormatException('请选择一项当前可用的已审服务。');
        }
        final kind = o['specification']['service']['kind'];
        value = {
          'avatar_id': kind == 'HALO_REVIEW' ? null : chosen(a, '具体数字人'),
          'spec_id': o['spec_id'],
          'renewal_reminder': kind == 'AVATAR_HOSTING' && reminder
        };
        break;
      case 'SUPPLEMENT':
        if (files.isEmpty) throw const FormatException('请上传补充材料。');
        value = {
          'evidence_asset_ids': files,
          'note': input('reason', '补充说明'),
          if (classified) 'certification_materials': classifiedBody()
        };
        break;
      case 'APPEAL':
        if (files.isEmpty) throw const FormatException('请上传异议证据。');
        value = {
          'evidence_asset_ids': files,
          'reason': input('reason', '异议原因')
        };
        break;
      case 'WITHDRAW':
      case 'CANCEL':
        value = {'reason': input('reason', '办理原因')};
        break;
      case 'REMINDER':
        value = {'enabled': reminder};
        break;
      case 'SYNC':
        value = {};
        break;
      default:
        throw const FormatException('这个办理入口不存在。');
    }
    return value;
  }

  Map<String, dynamic> classifiedBody() {
    if (classifiedFiles['model_card_asset_id']!.length != 1 ||
        ['lifestyle_asset_ids', 'full_body_asset_ids'].any((k) =>
            classifiedFiles[k]!.isEmpty || classifiedFiles[k]!.length > 10)) {
      throw const FormatException('请分别上传一份模卡、1至10张生活照及全身照。');
    }
    if ({...files, ...classifiedFiles.values.expand((x) => x)}.length > 30) {
      throw const FormatException('审核文件去重后最多30份。');
    }
    return {
      'model_card_asset_id': classifiedFiles['model_card_asset_id']!.single,
      'lifestyle_asset_ids': classifiedFiles['lifestyle_asset_ids'],
      'full_body_asset_ids': classifiedFiles['full_body_asset_ids'],
      'personal_introduction':
          input('personal_introduction', '个人简介', max: 2000),
      'resume': input('resume', '文字简历', max: 8000)
    };
  }

  List<Widget> classifiedInputs() => [
        appNotice('分类资料仅供本人和获准审核岗位查看，上传不代表认证通过。'),
        for (final entry in const {
          'model_card_asset_id': '模卡（PNG、JPEG或PDF，一份）',
          'lifestyle_asset_ids': '生活照（PNG或JPEG，1—10张）',
          'full_body_asset_ids': '全身照（PNG或JPEG，1—10张）'
        }.entries)
          tradeSection(entry.value, [
            ArtistFiles(
                key: ValueKey(entry.key),
                api: api,
                person: detail!.person,
                purpose: 'REVIEW_EVIDENCE',
                ids: classifiedFiles[entry.key]!,
                allowedMediaTypes: entry.key == 'model_card_asset_id'
                    ? const ['image/png', 'image/jpeg', 'application/pdf']
                    : const ['image/png', 'image/jpeg'],
                maxFiles: entry.key == 'model_card_asset_id' ? 1 : 10,
                controlsBusy: fileBusy,
                enabled: !busy &&
                    !conflict &&
                    allowed &&
                    (uploadingCategory == null ||
                        uploadingCategory == entry.key),
                onBusy: (v) {
                  if (mounted) {
                    setState(() {
                      fileBusy = v;
                      if (v) {
                        uploadingCategory = entry.key;
                      } else if (!unresolvedFile) {
                        uploadingCategory = null;
                      }
                    });
                  }
                },
                onChanged: (ids) =>
                    change(() => classifiedFiles[entry.key] = ids))
          ]),
        text('personal_introduction', '个人简介', lines: 3, max: 2000),
        text('resume', '文字简历', lines: 5, max: 8000)
      ];
  bool get ready {
    try {
      body();
      return true;
    } on FormatException {
      return false;
    }
  }

  String? verifiedGranteeId, verifiedGranteeName;
  bool readingGrantee = false;

  Future<void> checkGrantee() async {
    final id = controller('grantee').text.trim();
    if (!artistId(id) || readingGrantee) return;
    final epoch = widget.session.epoch;
    setState(() => readingGrantee = true);
    try {
      final name = await consentGranteeName(id);
      if (!mounted ||
          epoch != widget.session.epoch ||
          controller('grantee').text.trim() != id) return;
      setState(() {
        verifiedGranteeId = id;
        verifiedGranteeName = name;
      });
    } finally {
      if (mounted) setState(() => readingGrantee = false);
    }
  }

  Widget granteeSummary() => ValueListenableBuilder<TextEditingValue>(
      valueListenable: controller('grantee'),
      builder: (context, value, _) {
        final id = value.text.trim();
        final own = id.isNotEmpty && id == detail?.person.owner;
        final name = own
            ? '本人'
            : id == verifiedGranteeId
                ? verifiedGranteeName
                : null;
        return Wrap(crossAxisAlignment: WrapCrossAlignment.center, children: [
          Text(name == null ? '使用方名称待核验，请核对完整编号。' : '使用方 · $name'),
          if (!own && artistId(id))
            TextButton(
                onPressed: readingGrantee || busy ? null : checkGrantee,
                child: Text(readingGrantee ? '正在核验' : '核对使用方名称')),
        ]);
      });

  Future<String?> consentGranteeName(String id) async {
    final session = widget.session;
    if (id == detail?.person.owner) return '本人';
    for (final entry in session.parties) {
      final party = entry['party'];
      if (party is Map &&
          party['id'] == id &&
          party['display_name'] is String) {
        return party['display_name'];
      }
    }
    try {
      final party = await session.read('/api/v1/directory/organizations/$id');
      if (party['party_id'] == id && party['display_name'] is String) {
        return party['display_name'];
      }
    } on AccountError {
      // A known partner can have a private relationship without a public profile.
    }
    try {
      final gigApi = GigApi(session);
      final relations = await gigApi.all('RELATION');
      for (final relation in relations) {
        if (relation.owner == id &&
            relation.counterparty == detail?.person.owner) {
          return (await gigApi.relationNames(relation))[id];
        }
      }
    } on AccountError {
      // Keep the exact reference in details when neither name source is readable.
    }
    return null;
  }

  List<Widget> consentFacts(Map<String, dynamic> data, String? granteeName,
      {required bool retry}) {
    final consent = artistMap(data['consent']);
    final grantee = consent['grantee_party_id'] as String;
    final features = artistStrings(consent['features']);
    final purposes = artistStrings(consent['purposes']);
    final uses = artistStrings(consent['stock_commercial_uses'] ?? []);
    final territories = artistStrings(consent['territories']);
    final selected = detail?.avatars
        .where((item) => item.id == data['avatar_id'])
        .firstOrNull;
    final excluded = [
      if (!features.contains('VOICE')) '声音使用',
      if (!purposes.contains('PUBLIC_DISPLAY')) '公开展示',
    ];
    return [
      Text(retry ? '继续提交同一份授权，保留之前选定的范围。' : '提交后进入审核。请先确认下面的授权范围。'),
      tradeFact('授权人', detail == null ? '本人' : '本人 · ${detail!.person.name}'),
      tradeFact('授权形象', selected?.name ?? '原选定的数字人（名称暂不可读）'),
      tradeFact(
          '使用方',
          granteeName ??
              '名称暂不可读 · 尾号 ${grantee.substring(grantee.length - 4)}'),
      if (granteeName == null) const Text('可返回检查使用方，或展开详情核对完整编号。'),
      tradeFact('授权内容', features.map((v) => artistFeatures[v] ?? v).join('、')),
      tradeFact('使用用途', purposes.map((v) => artistPurposes[v] ?? v).join('、')),
      if (uses.isNotEmpty)
        tradeFact('商用范围', uses.map((v) => commercialUses[v] ?? v).join('、')),
      tradeFact(
          '使用地区',
          territories
              .map((v) => v == 'WORLDWIDE' ? '全球' : licenseCountries[v] ?? v)
              .join('、')),
      tradeFact('开始时间', zonedTradeDate(consent['valid_from'])),
      tradeFact('截止时间', zonedTradeDate(consent['valid_until'])),
      if (excluded.isNotEmpty) Text('本次授权不包含${excluded.join('或')}。'),
      const Text('提交后可在授权记录中查看进度及撤回。'),
      ExpansionTile(
        title: const Text('查看完整授权内容'),
        children: [ContractText(value: data)],
      ),
    ];
  }

  Future<void> submit({bool retry = false}) async {
    if (busy || fileBusy) return;
    final epoch = widget.session.epoch, party = widget.session.partyId;
    Map<String, dynamic> data;
    try {
      data = retry ? Map<String, dynamic>.from(pending!['body']) : body();
    } on FormatException catch (e) {
      setState(() => error = e.message);
      return;
    }
    String? granteeName;
    if (mode == 'CONSENT') {
      setState(() => busy = true);
      try {
        granteeName = await consentGranteeName(
            artistMap(data['consent'])['grantee_party_id']);
      } finally {
        if (mounted) setState(() => busy = false);
      }
      if (!mounted ||
          epoch != widget.session.epoch ||
          party != widget.session.partyId) {
        return;
      }
    }
    final accepted = mode == 'CONSENT'
        ? await tradeConfirm(
            context,
            retry ? '继续提交本次授权' : '确认本次授权',
            consentFacts(data, granteeName, retry: retry),
            backLabel: '返回修改',
            confirmLabel: retry ? '继续提交' : '确认并提交',
          )
        : await tradeConfirm(
            context,
            retry
                ? '恢复上次艺人操作'
                : mode == 'AVATAR'
                    ? '确认建立数字人档案'
                    : '确认这次办理内容',
            [
                if (mode == 'AVATAR') tradeFact('数字人名称', data['display_name']),
                if (mode == 'VARIANT' && !retry) ...[
                  tradeFact(
                      '数字人',
                      detail?.avatars
                          .where((a) => a.id == avatar)
                          .firstOrNull
                          ?.name),
                  tradeFact('版本类型', variantKind == 'VOICE' ? '声音版本' : '造型版本'),
                  tradeFact('版本名称', data['variant']['display_name']),
                  tradeFact('用途', '私人存档'),
                  tradeFact('已选材料',
                      '${(data['variant']['material_asset_ids'] as List).length} 份'),
                ],
                if (detail != null) tradeFact('真人本人', detail!.person.name),
                tradeFact('办事身份', widget.session.party?['display_name']),
                if (mode == 'SERVICE' && freeOffer != null)
                  const Text('本次免费申请无需付款；人工创建结果另行核对。'),
                if (mode == 'SERVICE' &&
                    services?.offers
                                .where((r) => r['spec_id'] == offer)
                                .firstOrNull?['specification']['service']
                            ['failure_policy'] ==
                        'REVIEW_FEE_NON_REFUNDABLE')
                  const Text('10元为一次人工审核费，不支持常规退款，付款不代表通过。'),
                if (mode == 'AVATAR')
                  const Text('基础建档和托管免费。建档不会生成模型或公开形象，后续使用仍需本人授权。')
                else
                  const Text('本次仅提交所列事项，付款、审核批准、公开展示和长期模型分别核对。'),
                ExpansionTile(
                    title: const Text('核对本次完整提交内容'),
                    children: [ContractText(value: data)]),
              ]);
    if (!accepted ||
        !mounted ||
        busy ||
        epoch != widget.session.epoch ||
        party != widget.session.partyId) {
      return;
    }
    setState(() {
      busy = true;
      error = null;
      notice = null;
    });
    try {
      final result = retry
          ? await api.retry(path, person: detail?.person)
          : await api.post(path, data,
              version: versioned ? record?.version : null,
              person: detail?.person);
      if (!mounted) return;
      dirty = false;
      conflict = false;
      final route = mode == 'PERSON'
          ? artistPersonRoute(result['id'])
          : mode == 'AVATAR'
              ? artistPersonRoute(widget.personId!)
              : artistRecordRoute(widget.personId!, result['id']);
      Navigator.pushReplacementNamed(context, route);
    } on AccountError catch (e) {
      if (mounted) {
        setState(() {
          error = artistError(e, writing: true);
          if (e.status == 412) {
            conflict = true;
            latest = null;
          }
        });
      }
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  Future<void> readCurrent() async {
    setState(() {
      busy = true;
      error = null;
    });
    try {
      final r = await api.record(widget.personId!, widget.recordId!,
          service: ['CANCEL', 'REMINDER', 'SYNC'].contains(mode));
      if (mounted) setState(() => latest = r);
    } on AccountError catch (e) {
      if (mounted) setState(() => error = artistError(e));
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  Future<bool> leave() async {
    if (locked) {
      ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('操作或文件结果尚未确认，请先恢复原请求核对。')));
      return false;
    }
    return !dirty ||
        await tradeConfirm(context, '离开当前表单？',
            [const Text('尚未提交的输入与材料引用不会保存在这份申请中。返回后可以继续填写。')]);
  }

  Widget text(String key, String label,
          {int lines = 1, int max = 120, String? hint, bool required = true}) =>
      Padding(
          padding: const EdgeInsets.only(bottom: 18),
          child: TextField(
              key: ValueKey('artist-field-$key'),
              controller: controller(key),
              enabled: enabled,
              maxLength: max,
              minLines: lines,
              maxLines: lines + 3,
              onTapOutside: (_) =>
                  FocusManager.instance.primaryFocus?.unfocus(),
              decoration: InputDecoration(
                  labelText: '$label${required ? ' · 必填' : ''}',
                  hintText: hint),
              onChanged: (_) => change(() {
                    if (key == 'existingMaterials') clearPortrait();
                    if (key == 'consent' && mode == 'LISTING')
                      clearListingChoices();
                  })));
  Widget date(String key, String label, {String? hint}) => Padding(
      padding: const EdgeInsets.only(bottom: 18),
      child: KeyedSubtree(
          key: ValueKey('artist-field-$key'),
          child: v5DateField(context,
              label: '$label · 必填',
              value: controller(key).text,
              enabled: enabled,
              hint: hint,
              onChanged: (value) =>
                  change(() => controller(key).text = value))));
  Widget select(String label, String? value, List<(String, String)> options,
          ValueChanged<String?> update, {String? key}) =>
      Padding(
          padding: const EdgeInsets.only(bottom: 18),
          child: DropdownButtonFormField<String>(
              key: ValueKey(
                  '${key ?? 'artist-select-$label'}:$value:${options.map((o) => o.$1).join(',')}'),
              initialValue: options.any((o) => o.$1 == value) ? value : null,
              isExpanded: true,
              isDense: false,
              itemHeight: null,
              decoration: InputDecoration(labelText: label),
              items: options
                  .map((o) => DropdownMenuItem(
                      value: o.$1,
                      child: Padding(
                          padding: const EdgeInsets.symmetric(vertical: 8),
                          child: Text(o.$2))))
                  .toList(),
              onChanged: enabled ? (v) => change(() => update(v)) : null));
  Widget choices(Map<String, String> names, Set<String> picked,
          {bool purpose = false}) =>
      Column(children: [
        for (final entry in names.entries)
          CheckboxListTile(
              contentPadding: EdgeInsets.zero,
              controlAffinity: ListTileControlAffinity.leading,
              title: Text(entry.value, style: const TextStyle(fontSize: 14)),
              value: picked.contains(entry.key),
              onChanged: !enabled ||
                      purpose && entry.key == 'LONG_LIVED_MODEL' ||
                      purpose &&
                          !picked.contains(entry.key) &&
                          picked.length >= 4
                  ? null
                  : (v) => change(() {
                        v == true
                            ? picked.add(entry.key)
                            : picked.remove(entry.key);
                      }))
      ]);
  Widget fileInput() => detail == null
      ? const SizedBox.shrink()
      : ArtistFiles(
          api: api,
          person: detail!.person,
          purpose: purpose,
          ids: files,
          allowedMediaTypes: mode != 'VARIANT'
              ? null
              : variantKind == 'LOOK'
                  ? const ['image/jpeg', 'image/png']
                  : const ['audio/wav', 'audio/mpeg'],
          controlsBusy: fileBusy,
          enabled: !busy &&
              pending == null &&
              !conflict &&
              allowed &&
              (uploadingCategory == null || uploadingCategory == 'other'),
          onBusy: (b) {
            if (mounted) {
              setState(() {
                fileBusy = b;
                if (b) {
                  uploadingCategory = 'other';
                } else if (!unresolvedFile) {
                  uploadingCategory = null;
                }
              });
            }
          },
          onChanged: (ids) {
            change(() {
              files = ids;
              clearPortrait();
            });
            unawaited(readPortraitOptions());
          });
  Widget haloMaterials() => tradeSection('认证材料准备提示', [
        appNotice('按本次认证要求准备材料，统一在下方上传。以下分类是准备提示，不会新增必填项或根据文件数量认定缺项。'),
        tradeFact('形象模卡', '按认证模板提供本人模卡。'),
        tradeFact('生活照', '清楚呈现本人当前形象。'),
        tradeFact('全身照', '按模板要求提供完整照片。'),
        tradeFact('补充材料（选填）', '一寸照或简历，可按认证要求补充。'),
      ]);
  Widget avatarInput() => select('具体数字人', avatar, [
        for (final a in detail?.avatars ?? <ArtistAvatar>[]) (a.id, a.name)
      ], (v) {
        avatar = v;
        previous = null;
        consent = null;
        look = null;
        voice = null;
        if (mode == 'LISTING') {
          clearListingChoices();
          clearPortrait();
          scheduleMicrotask(readPortraitOptions);
        }
      });
  List<ArtistRecord> get consentOptions => consents
      .where((r) =>
          r.status == 'APPROVED' &&
          r.avatarId == avatar &&
          (r.data['features'] as List).contains(
              mode == 'VARIANT' && variantKind == 'VOICE' ? 'VOICE' : 'FACE') &&
          (mode != 'LISTING' ||
              voice == null ||
              (r.data['features'] as List).contains('VOICE')) &&
          (r.data['purposes'] as List).contains(
              mode == 'LISTING' ? 'PUBLIC_DISPLAY' : 'PRIVATE_ARCHIVE') &&
          r.data['grantee_party_id'] == detail?.person.owner &&
          DateTime.parse(r.data['valid_from']).isBefore(DateTime.now()) &&
          DateTime.parse(r.data['valid_until']).isAfter(DateTime.now()))
      .toList();
  String? get variantConsentId {
    final eligible = consentOptions;
    if (eligible.any((r) => r.id == consent)) return consent;
    return eligible.length == 1 ? eligible.single.id : null;
  }

  String consentLabel(ArtistRecord r) =>
      '${artistNames(r.data['features'], artistFeatures)} · '
      '${artistNames(r.data['purposes'], artistPurposes)}\n'
      '有效期：${artistWhen(r.data['valid_from'])} 至 ${artistWhen(r.data['valid_until'])}';

  Future<void> variantSelection({String? nextKind, String? nextAvatar}) async {
    if (!enabled ||
        (nextKind != null && nextKind == variantKind) ||
        (nextAvatar != null && nextAvatar == avatar)) return;
    final epoch = widget.session.epoch, party = widget.session.partyId;
    final hasReferences = files.isNotEmpty ||
        previous != null ||
        consent != null ||
        controller('existingMaterials').text.isNotEmpty;
    if (hasReferences &&
        !await tradeConfirm(
            context, '更换本次版本？', [const Text('更换后需要重新核对材料、前一版本和授权。版本名称保留。')],
            backLabel: '保留当前版本', confirmLabel: '继续更换')) return;
    if (!mounted ||
        !enabled ||
        epoch != widget.session.epoch ||
        party != widget.session.partyId) return;
    change(() {
      if (nextKind != null) variantKind = nextKind;
      if (nextAvatar != null) avatar = nextAvatar;
      previous = null;
      consent = null;
      files = [];
      controller('existingMaterials').clear();
      controller('consent').clear();
    });
  }

  Widget variantAvatarInput() {
    final current = detail?.avatars.where((a) => a.id == avatar).firstOrNull;
    return ListTile(
      contentPadding: EdgeInsets.zero,
      minTileHeight: 52,
      title: Text(current?.name ?? '选择数字人',
          style: const TextStyle(fontSize: 20, fontWeight: FontWeight.w700)),
      subtitle: Text(detail?.person.name ?? ''),
      trailing: const Text('更换 ›'),
      onTap: !enabled
          ? null
          : () async {
              final epoch = widget.session.epoch,
                  party = widget.session.partyId;
              final selected = await showModalBottomSheet<String>(
                context: context,
                backgroundColor: AccountTheme.surface,
                builder: (c) => AccountTheme(
                    child: SafeArea(
                        child: ListView(shrinkWrap: true, children: [
                  for (final a in detail?.avatars ?? <ArtistAvatar>[])
                    ListTile(
                        minTileHeight: 52,
                        title: Text(a.name),
                        selected: a.id == avatar,
                        onTap: () => Navigator.pop(c, a.id)),
                ]))),
              );
              if (mounted &&
                  selected != null &&
                  epoch == widget.session.epoch &&
                  party == widget.session.partyId)
                await variantSelection(nextAvatar: selected);
            },
    );
  }

  Widget variantConsentInput() {
    if (!self) return text('consent', '本人提供的有效同意记录编号', max: 36);
    final options = consentOptions;
    if (options.isEmpty)
      return tradeSection('用途授权', [
        Text(variantKind == 'VOICE' ? '暂无声音授权' : '暂无形象授权'),
        if (avatar != null)
          tradeButton(
              '办理本人同意',
              enabled
                  ? () async {
                      final epoch = widget.session.epoch,
                          party = widget.session.partyId;
                      await Navigator.pushNamed(
                          context,
                          artistFormRoute('CONSENT',
                              personId: detail!.person.id, avatarId: avatar));
                      if (!mounted ||
                          epoch != widget.session.epoch ||
                          party != widget.session.partyId) return;
                      setState(() => busy = true);
                      try {
                        final fresh =
                            await api.allRecords(detail!.person.id, 'CONSENT');
                        if (mounted &&
                            epoch == widget.session.epoch &&
                            party == widget.session.partyId) {
                          setState(() {
                            consents
                              ..clear()
                              ..addAll(fresh);
                            if (!consentOptions.any((r) => r.id == consent))
                              consent = null;
                          });
                        }
                      } on AccountError catch (e) {
                        if (mounted) setState(() => error = artistError(e));
                      } finally {
                        if (mounted) setState(() => busy = false);
                      }
                    }
                  : null,
              outline: true),
      ]);
    if (options.length > 1) {
      return select(
          '选择用途授权',
          variantConsentId,
          [
            for (final r in options) (r.id, consentLabel(r)),
          ],
          (v) => consent = v);
    }
    final r = options.single;
    return ExpansionTile(
      tilePadding: EdgeInsets.zero,
      title: const Text('用途授权'),
      subtitle: const Text('已选 · 本人私人存档'),
      children: [
        tradeFact('授权对象',
            detail?.avatars.where((a) => a.id == avatar).firstOrNull?.name),
        tradeFact('接收方', '本人 · ${detail?.person.name ?? ''}'),
        tradeFact('授权内容', artistNames(r.data['features'], artistFeatures)),
        tradeFact('用途', artistNames(r.data['purposes'], artistPurposes)),
        tradeFact(
            '地区',
            (r.data['territories'] as List)
                .map((v) => licenseCountries[v] ?? v)
                .join('、')),
        tradeFact('有效期',
            '${artistWhen(r.data['valid_from'])} 至 ${artistWhen(r.data['valid_until'])}'),
        SelectableText(r.data['terms']),
      ],
    );
  }

  Widget consentInput() => self
      ? select('本人已批准且有效的同意', consent, [
          for (final r in consentOptions)
            (
              r.id,
              '${shortSupplyId(r.id)} · ${artistNames(r.data['features'], artistFeatures)}'
            )
        ], (v) {
          consent = v;
          if (mode == 'LISTING' &&
              (listingOptionsRead || importedListingFiles.isNotEmpty)) {
            clearListingChoices();
            clearPortrait();
            scheduleMicrotask(readPortraitOptions);
          }
        })
      : text('consent', '本人提供的有效同意记录编号', max: 36);
  List<Widget> inputs() {
    switch (mode) {
      case 'PERSON':
        return [
          tradeSection('本人资料', [text('name', '本人档案显示名称')]),
          appNotice('只能为当前账号本人建立真人档案。建档后仍需服务方核验，不能自行提交已实名结果。')
        ];
      case 'AVATAR':
        return [
          tradeSection('数字人名称', [text('name', '数字人名称')]),
          tradeSection('基础创建与托管永久免费', [
            const Text('本步建立属于这位真人的数字人档案，不扣款。人工服务另行报价。',
                style: TextStyle(fontSize: 13, height: 1.6)),
          ]),
          tradeSection('建立档案之后', [
            const Text('在本人档案中补充形象、声音及具体用途的授权材料，再进入实际创建服务申请。',
                style: TextStyle(fontSize: 13, height: 1.6)),
            const SizedBox(height: 12),
            const Text('这里没有上传材料或保存业务草稿。提交不会即时生成长期模型，不产生训练或托管费用；真实交付另行核对。',
                style: TextStyle(
                    fontSize: 12, height: 1.6, color: AccountTheme.muted)),
          ])
        ];
      case 'IDENTITY':
        if (const bool.fromEnvironment('CLIENT_TEST_ONLY')) {
          return [appNotice('本页使用模拟核验，不采集人脸或身份证。点击提交后选择模拟结果；不会产生真实实名。')];
        }
        return [
          appNotice('请提供实名服务方当前会话引用。仅接收受信结果，不能自行选择“已实名”。'),
          tradeSection('服务方核验', [text('session', '实名服务会话引用', max: 128)])
        ];
      case 'CONSENT':
        return [
          Container(
              padding: const EdgeInsets.all(18),
              margin: const EdgeInsets.only(bottom: 20),
              decoration: BoxDecoration(
                  color: const Color(0xFF202320),
                  borderRadius: BorderRadius.circular(16)),
              child: const Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Text('本人肖像、声音与明确用途',
                        style: TextStyle(
                            color: Colors.white,
                            fontSize: 18,
                            fontWeight: FontWeight.w700)),
                    SizedBox(height: 12),
                    Text('亲友须由权利人本人确认；企业代表权不是个人肖像授权。未成年人流程暂未开放。',
                        style:
                            TextStyle(color: Color(0xFFDDDFDA), height: 1.6)),
                  ])),
          avatarInput(),
          tradeSection('授权对象与用途', [
            choices(artistFeatures, features),
            choices(artistPurposes, purposes, purpose: true),
            if (purposes.contains('STOCK_COMMERCIAL')) ...[
              const Text('明确商用用途（须覆盖所填地域和期间）'),
              choices(commercialUses, selectedCommercialUses)
            ]
          ]),
          text('grantee', '使用方主体编号', max: 36),
          granteeSummary(),
          text('territories', '适用地区', hint: '多个地区以逗号分隔', max: 2000),
          date('from', '开始时间'),
          date('until', '截止时间'),
          text('terms', '本人同意条款', lines: 3, max: 8000),
          tradeSection('上传授权材料', [
            const Text('保存材料不代表已核验或可公开使用；脸部、声音、用途和期限须分别取得本人同意。',
                style: TextStyle(
                    fontSize: 12, color: AccountTheme.muted, height: 1.5)),
            const SizedBox(height: 12),
            fileInput()
          ])
        ];
      case 'DELEGATION':
        return [
          appNotice('先接受MCN合作关系，再单独明确委托。本人同意、签署和佣金调整不属于代办事项。'),
          if (relations.isEmpty)
            appNotice('暂无已接受且有效的MCN合作关系，可先在“MCN直接合作”查看或办理。'),
          select(
              '已接受的机构合作关系',
              relation,
              [
                for (final r in relations)
                  (
                    r.id,
                    '${relationNames[r.id] ?? '机构名称暂不可读'} · 合作至 ${r.data['valid_until'].toString().substring(0, 10)}'
                  )
              ],
              (v) => relation = v),
          tradeSection('逐项确认代办范围', [
            choices(artistActions, delegated),
            const Text('机构名单可见需要单独允许“查看艺人资料”。',
                style: TextStyle(fontSize: 12, color: AccountTheme.muted))
          ]),
          date('from', '委托开始时间'),
          date('until', '委托截止时间', hint: '不得超出已接受合作关系的期限。'),
          text('terms', '委托约定', lines: 3, max: 8000),
          fileInput(),
        ];
      case 'VARIANT':
        return [
          variantAvatarInput(),
          Wrap(spacing: 12, runSpacing: 8, children: [
            for (final item in const [('LOOK', '造型版本'), ('VOICE', '声音版本')])
              ChoiceChip(
                  label: Padding(
                      padding: const EdgeInsets.symmetric(vertical: 8),
                      child: Text(item.$2)),
                  selected: variantKind == item.$1,
                  onSelected: enabled
                      ? (_) => variantSelection(nextKind: item.$1)
                      : null),
          ]),
          const SizedBox(height: 16),
          text('name', '版本名称'),
          select(
              '承接哪一版',
              previous ?? '',
              [
                ('', '首次记录，不承接旧版'),
                for (final r in (variantKind == 'LOOK' ? looks : voices)
                    .where((r) => r.avatarId == avatar))
                  (r.id, '${r.data['display_name']} · 第${r.data['revision']}版')
              ],
              (v) => previous = v == '' ? null : v),
          variantConsentInput(),
          tradeSection('这一版私人材料', [
            if (self || actions.contains('MANAGE_MATERIALS')) ...[
              fileInput(),
              if (detail != null)
                ExpansionTile(
                  title: const Text('上传更大的私有脸声原件'),
                  maintainState: true,
                  children: [
                    Phase3TransferForm(
                      key: ValueKey((api.session.epoch, variantKind)),
                      api: Phase3Api(api.session),
                      target: detail!.person.id,
                      purpose: variantKind == 'LOOK'
                          ? 'ARTIST_PHOTO'
                          : 'ARTIST_VOICE',
                      enabled: enabled && files.length < 30,
                      onFile: (id) =>
                          change(() => files = {...files, id}.toList()),
                    )
                  ],
                ),
            ] else
              text('existingMaterials', '本人已提供的材料编号',
                  lines: 2, max: 1500, hint: '多个材料编号以逗号分隔。当前委托未允许代传材料。')
          ]),
          appNotice('新版本保留前一版引用，不覆盖旧版本。档案记录不表示模型训练成功。')
        ];
      case 'HALO':
        return [
          Container(
              padding: const EdgeInsets.all(18),
              margin: const EdgeInsets.only(bottom: 20),
              decoration: BoxDecoration(
                  color: AccountTheme.surface,
                  borderRadius: BorderRadius.circular(16)),
              child: const Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text('认证、成长与评价分别记录',
                        style: TextStyle(
                            fontSize: 16, fontWeight: FontWeight.w600)),
                    SizedBox(height: 8),
                    Text('L1免费核验；L2按已审服务申请人工审核。L3不在此付费升级。付款只进入审核流程，不代表认证通过。',
                        style: TextStyle(
                            fontSize: 12,
                            height: 1.6,
                            color: AccountTheme.muted)),
                  ])),
          RadioGroup<int>(
              groupValue: halo,
              onChanged: (value) {
                if (!enabled || value == null) return;
                change(() => halo = value);
              },
              child: Column(children: [
                for (final option in const [(1, 'L1免费认证'), (2, 'L2认证审核')])
                  Container(
                      decoration: const BoxDecoration(
                          border: Border(
                              bottom: BorderSide(color: AccountTheme.border))),
                      child: RadioListTile<int>(
                          contentPadding: EdgeInsets.zero,
                          title: Text(option.$2),
                          value: option.$1,
                          enabled: enabled)),
              ])),
          if (halo == 2)
            select(
                '沿用同一笔L2审核服务',
                serviceId,
                [
                  for (final r in serviceRecords.where((r) =>
                      r.data['kind'] == 'HALO_REVIEW' &&
                      r.data['specification']['service']['halo_level'] == 2 &&
                      r.status == 'READY'))
                    (
                      r.id,
                      '审核服务 ${shortSupplyId(r.id)} · ${artistMoney(r.data['price_minor'])}'
                    )
                ],
                (v) => serviceId = v),
          if (halo == 2)
            for (final original in serviceRecords.where((r) =>
                r.id == serviceId &&
                r.data['kind'] == 'HALO_REVIEW' &&
                r.data['specification']['service']['halo_level'] == 2 &&
                r.status == 'READY'))
              Container(
                  margin: const EdgeInsets.symmetric(vertical: 16),
                  padding: const EdgeInsets.all(20),
                  decoration: BoxDecoration(
                      color: const Color(0xFF202320),
                      borderRadius: BorderRadius.circular(16)),
                  child: Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        const Text('本次选定原审核服务费用',
                            style: TextStyle(color: Color(0xFFDDDFDA))),
                        const SizedBox(height: 12),
                        Text(artistMoney(original.data['price_minor']),
                            style: const TextStyle(
                                color: Colors.white,
                                fontSize: 32,
                                fontWeight: FontWeight.w700)),
                        const SizedBox(height: 12),
                        const Text('沿用这笔已就绪审核服务，不在此重复缴费；费用不代表审核通过。',
                            style: TextStyle(
                                color: Color(0xFFDDDFDA), height: 1.6)),
                      ])),
          appNotice('L1免费。L2先核对已付款的同一笔审核服务；补件沿用原申请。L3尚不开放。'),
          if (classified) ...classifiedInputs() else haloMaterials(),
          CheckboxListTile(
              contentPadding: EdgeInsets.zero,
              value: promise,
              onChanged:
                  enabled ? (v) => change(() => promise = v == true) : null,
              title: const Text('本人确认所交形象、声音与证据的权属，并接受人工审核')),
          fileInput(),
        ];
      case 'LISTING':
        return [
          avatarInput(),
          appNotice('公开资料须审核后展示。当前页面提交待审版本，不把私人材料自动公开；已有公开版本须按原审核记录核对。'),
          tradeSection('艺人基本资料', [
            text('name', '公开名称'),
            text('intro', '个人简介', lines: 3, max: 2000),
            text('city', '常驻城市（公开资料与筛选）', max: 100),
            text('tags', '公开标签', hint: '多个标签以逗号分隔', max: 600),
          ]),
          consentInput(),
          select(
              '已记录造型版本',
              look,
              [
                for (final r in looks.where((r) => r.avatarId == avatar))
                  (r.id, r.data['display_name'])
              ],
              (v) => look = v),
          select(
              '声音版本（可不选）',
              voice ?? '',
              const [('', '不指定声音版本')] +
                  [
                    for (final r in voices.where((r) => r.avatarId == avatar))
                      (r.id, r.data['display_name'] as String)
                  ], (v) {
            voice = v == '' ? null : v;
            consent = null;
            if (listingOptionsRead || importedListingFiles.isNotEmpty) {
              clearListingChoices();
              clearPortrait();
              scheduleMicrotask(readPortraitOptions);
            }
          }),
          appNotice('声音版本用于说明本次引用的版本；声音预览仍按下方指定材料随本次申请独立审核。'),
          SwitchListTile(
              contentPadding: EdgeInsets.zero,
              value: audition,
              onChanged:
                  enabled ? (v) => change(() => audition = v == true) : null,
              title: const Text('本次申请允许公开试镜展示'),
              subtitle: const Text('保存不表示已公开；需核对本次审核与当前授权。')),
          tradeSection('只公开指定预览，最多六份', [
            if (self || actions.contains('MANAGE_MATERIALS'))
              fileInput()
            else
              text('existingMaterials', '本人指定公开预览的材料编号', lines: 2, max: 300)
          ]),
          if (self || actions.contains('MANAGE_MATERIALS'))
            tradeSection('已审核模卡与已交付定妆照', [
              tradeButton(
                  '读取当前数字人的可选预览',
                  enabled &&
                          avatar != null &&
                          (self
                              ? consent != null
                              : controller('consent').text.trim().length == 36)
                      ? readListingChoices
                      : null,
                  outline: true),
              if (listingOptionsRead && listingOptions.isEmpty)
                const Text('当前数字人没有符合本次展示规格的已审核材料。'),
              if (listingOptions.isNotEmpty)
                const Text('添加后仍须提交公开申请并通过审核。正面半身照可作为本次展示封面，也可改选其他图片。'),
              if (files.any((id) => importedListingFiles[id] == true))
                const Text('此申请附带公开标签“AI 生成定妆照”。'),
              for (final entry in listingOptions.entries) ...[
                Text(entry.value.label),
                tradeButton(
                    entry.value.generated ? '选此原图送审' : '选此材料送审',
                    enabled &&
                            files.length < 6 &&
                            !files.contains(entry.key) &&
                            listingChoicesConsent ==
                                (self
                                    ? consent
                                    : controller('consent').text.trim())
                        ? () => addListingFile(entry.key)
                        : null,
                    outline: true),
              ],
            ]),
          tradeSection('公开主肖像（可不选）', [
            if (portraitBusy) const LinearProgressIndicator(),
            select(
                '选择本次预览中的照片',
                primaryPortrait ?? '',
                [
                  ('', '不设置主肖像'),
                  ...portraitOptions.entries.map((e) => (e.key, e.value))
                ],
                (v) => primaryPortrait = v == '' ? null : v),
            if (portraitError != null) appNotice(portraitError!),
            if (self || actions.contains('MANAGE_MATERIALS'))
              tradeButton('重新核对主肖像选项',
                  enabled && files.isNotEmpty ? readPortraitOptions : null,
                  outline: true)
            else
              appNotice('当前委托仅允许提交指定材料编号。选择主肖像还需本人或有材料管理权限的受托方核对照片；本次可先不设置。'),
            appNotice(
                '只可选择本次预览中的 JPEG 或 PNG。更换材料会清除选择；不设置时公开页保留占位。主肖像随本次新申请独立审核，提交后不会立即替换现有公开资料。'),
          ]),
          appNotice(
              '需要独立公开同意、有效托管与审核。关闭试镜展示可提交新公开申请并取消勾选；仍需独立复核，原申请在新申请获批前保持原状态。本人也可撤回原公开申请。')
        ];
      case 'SERVICE':
        final o = services?.offers
                .where((r) => r['spec_id'] == offer)
                .firstOrNull,
            s = o?['specification'];
        return [
          select('选择当前已审服务商品', offer, [
            for (final r in services?.freeOffers ?? <Map<String, dynamic>>[])
              ("free:${r['kind']}", "${artistServiceKinds[r['kind']]} · 永久免费"),
            for (final r in services?.offers ?? <Map<String, dynamic>>[])
              if (r['specification']['service']['halo_level'] != 3)
                (
                  r['spec_id'] as String,
                  '${r['title']} · ${artistMoney(r['price_minor'])}'
                )
          ], (v) {
            offer = v;
            reminder = false;
          }),
          if (freeOffer != null) ...[
            avatarInput(),
            appNotice('永久免费，无需付款或续费。创建等待人工交付基础档案；托管只登记权益，不代表云服务已上线或长期模型已生成。'),
            ContractText(value: freeOffer!['specification']['terms'])
          ],
          if (o != null) ...[
            tradeFact('服务种类', artistServiceKinds[s['service']['kind']]),
            tradeFact('商品价格', artistMoney(o['price_minor'])),
            if (s['service']['failure_policy'] == 'REVIEW_FEE_NON_REFUNDABLE')
              appNotice('10元为一次人工审核费，不支持常规退款。付款不代表通过；补件不重复收费。请在付款前核对。'),
            tradeFact('交付内容', (s['deliverables'] as List).join('、')),
            tradeFact('原商品重试次数', s['service']['retry_limit']),
            if (s['service']['kind'] == 'AVATAR_HOSTING')
              tradeFact('托管月数', s['service']['hosting_months']),
            ContractText(value: s['terms']),
            if (s['service']['kind'] != 'HALO_REVIEW') avatarInput(),
            if (s['service']['kind'] == 'AVATAR_HOSTING')
              CheckboxListTile(
                  contentPadding: EdgeInsets.zero,
                  title: const Text('开启续托管提醒（不自动扣款）'),
                  value: reminder,
                  onChanged: enabled
                      ? (v) => change(() => reminder = v == true)
                      : null)
          ],
          if (services?.offers.isEmpty == true &&
              services?.freeOffers.isEmpty == true)
            appNotice('当前没有可订的已审服务商品，不能填写默认价格创建订单。'),
          if (freeOffer == null)
            appNotice('此步保存服务请求。平台报价、本人确认订单、实际付款和服务结果分别核对。'),
        ];
      case 'SUPPLEMENT':
      case 'APPEAL':
        return [
          if (mode == 'SUPPLEMENT' && record?.kind == 'HALO') ...[
            tradeSection('沿用原认证申请', [
              tradeFact('原申请等级', 'L${record!.data['level']}'),
              tradeFact(
                  '原审核服务',
                  record!.data['service_id'] == null
                      ? '本份申请未关联付费审核服务。'
                      : shortSupplyId(record!.data['service_id'])),
              appNotice('补件仍提交到这份原申请，沿用其原审核服务与费用，不另建服务或重复收费。'),
              if (record!.data['review'] != null)
                tradeFact('本次实际补件意见', record!.data['review']['reason']),
              supplyNote('按实际审核意见补充。当前记录未提供逐分类缺项清单，不能将下方提示当作已核定缺项。'),
            ]),
            if (record?.data['rule_version'] == 'CONTRACT_20261029') ...[
              CheckboxListTile(
                  title: const Text('替换分类资料，保留原版本'),
                  value: replaceMaterials,
                  onChanged: enabled
                      ? (v) => change(() => replaceMaterials = v == true)
                      : null),
              if (classified) ...classifiedInputs()
            ] else
              haloMaterials(),
          ],
          text('reason', mode == 'SUPPLEMENT' ? '补充说明' : '异议原因',
              lines: 3, max: 2000),
          fileInput(),
          appNotice(
              mode == 'SUPPLEMENT' ? '补充回到原申请，不再购买一笔审核服务。' : '提交独立异议，原拒绝结果仍保留。')
        ];
      case 'WITHDRAW':
      case 'CANCEL':
        return [
          text('reason', '办理原因', lines: 3, max: 2000),
          appNotice(mode == 'WITHDRAW'
              ? '撤回后新使用须重新核对；旧订单与已有合法许可另行处理。'
              : '如果已存在订单，需要先按原订单取消或退款，不能仅取消服务就表示退款到账。')
        ];
      case 'REMINDER':
        return [
          CheckboxListTile(
              contentPadding: EdgeInsets.zero,
              title: const Text('开启续托管提醒'),
              value: reminder,
              onChanged:
                  enabled ? (v) => change(() => reminder = v == true) : null),
          appNotice('提醒开关不授予扣款。续期仍需明确的新订单和实际支付。')
        ];
      case 'SYNC':
        return [appNotice('按同一笔原订单核对实际收款、托管有效期、服务与退款状态。不会新建付款或延长已生效的托管时间。')];
      default:
        return [];
    }
  }

  @override
  Widget build(BuildContext c) {
    final original = pending;
    Future<void> goBack() async {
      if (!await leave() || !c.mounted) return;
      if (Navigator.canPop(c)) {
        Navigator.pop(c);
      } else {
        Navigator.pushReplacementNamed(c, '/my-humans');
      }
    }

    return PopScope(
        canPop: !dirty && !locked,
        onPopInvokedWithResult: (didPop, _) async {
          if (!didPop) await goBack();
        },
        child: artistEditorScaffold(
            mode == 'WITHDRAW' && record?.kind == 'LISTING'
                ? '撤回这份公开展示'
                : _titles[mode] ?? '艺人办理',
            [
              tradeHeading(
                  mode == 'WITHDRAW' && record?.kind == 'LISTING'
                      ? '撤回这份公开展示'
                      : mode == 'IDENTITY'
                          ? '完成实名认证'
                          : mode == 'CONSENT'
                              ? '确认使用授权'
                              : mode == 'DELEGATION'
                                  ? '确认机构代表权'
                                  : mode == 'AVATAR'
                                      ? '创建数字人档案'
                                      : mode == 'LISTING'
                                          ? '艺人公开资料'
                                          : mode == 'HALO'
                                              ? '点亮主角光环'
                                              : _titles[mode] ?? '这个入口不存在',
                  eyebrow: mode == 'IDENTITY'
                      ? '身份与交易安全'
                      : ['CONSENT', 'DELEGATION'].contains(mode)
                          ? '权利链材料'
                          : '本人档案 / 明确用途',
                  fontSize: ['HALO', 'IDENTITY', 'CONSENT', 'DELEGATION']
                          .contains(mode)
                      ? 24
                      : [
                          'IDENTITY',
                          'CONSENT',
                          'DELEGATION',
                          'AVATAR',
                          'LISTING'
                        ].contains(mode)
                          ? 28
                          : 32),
              if (mode == 'IDENTITY')
                Container(
                    margin: const EdgeInsets.only(bottom: 20),
                    padding: const EdgeInsets.all(20),
                    decoration: BoxDecoration(
                        color: const Color(0xFF202320),
                        borderRadius: BorderRadius.circular(18)),
                    child: const Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text('实名认证免费',
                              style: TextStyle(
                                  color: Colors.white,
                                  fontSize: 18,
                                  fontWeight: FontWeight.w600)),
                          SizedBox(height: 8),
                          Text('成年实名可发普通通告，无需星探；机构按已审范围发布。其他业务仍须满足对应条件。',
                              style: TextStyle(
                                  fontSize: 12,
                                  height: 1.6,
                                  color: Color(0xFFDDDFDA))),
                        ])),
              if (['CONSENT', 'DELEGATION'].contains(mode))
                Padding(
                    padding: const EdgeInsets.only(bottom: 20),
                    child: Text(
                        mode == 'CONSENT'
                            ? '本页确认本人脸部、声音与具体用途。亲友的使用须由权利人本人确认；未成年人流程暂未开放。'
                            : '企业代表权不代替本人同意；代办范围与期限须单独确认。',
                        style: const TextStyle(
                            fontSize: 12,
                            height: 1.6,
                            color: AccountTheme.muted))),
              if (detail != null)
                tradeSection('这次为谁办理', [
                  tradeFact('真人本人', detail!.person.name),
                  tradeFact('所有权主体', shortSupplyId(detail!.person.owner)),
                  tradeFact('当前办事身份', widget.session.party?['display_name'])
                ]),
              if (record != null)
                tradeSection('原记录', [
                  tradeFact('记录编号', shortSupplyId(record!.id)),
                  tradeFact('当前状态', artistStatus(record!.status)),
                  tradeFact('当前版本', record!.version),
                  if (record!.data['review'] != null)
                    ContractText(value: record!.data['review']['reason'])
                ]),
              if (busy) const LinearProgressIndicator(),
              if (error != null) appNotice(error!, icon: Icons.error_outline),
              if (notice != null) appNotice(notice!),
              if (!busy && !allowed)
                appNotice(
                    '当前本人核验、办事身份、委托范围或记录状态不满足这一步。实名服务、儿童处理、L3和长期模型未具备条件时不会开放。'),
              if (original != null) ...[
                appNotice('上次操作结果尚未确认。本页暂时锁定，请恢复原内容、原版本和原请求编号核对。'),
                ExpansionTile(
                    title: const Text('查看上次待核对的提交内容'),
                    children: [ContractText(value: original['body'])]),
                tradeButton('恢复原艺人操作', busy ? null : () => submit(retry: true))
              ],
              ...inputs(),
              if (conflict) ...[
                appNotice('记录已有更新，本页填写与材料引用均已保留。请先核对当前版本，再决定是否继续。'),
                tradeButton('读取当前艺人记录核对', busy ? null : readCurrent,
                    outline: true),
                if (latest != null)
                  tradeSection('服务器当前记录', [
                    tradeFact('当前状态', artistStatus(latest!.status)),
                    tradeFact('当前版本', latest!.version),
                    if (latest!.data['review'] != null)
                      ContractText(value: latest!.data['review']['reason']),
                    tradeButton(
                        '保留本页输入，按当前版本继续',
                        busy
                            ? null
                            : () => setState(() {
                                  record = latest;
                                  latest = null;
                                  conflict = false;
                                  error = null;
                                }),
                        outline: true)
                  ]),
              ],
            ],
            onBack: goBack,
            footer: ['IDENTITY', 'CONSENT', 'DELEGATION', 'AVATAR', 'LISTING']
                    .contains(mode)
                ? LayoutBuilder(builder: (context, constraints) {
                    final back = OutlinedButton(
                        onPressed: locked ? null : goBack,
                        child: Text(mode == 'IDENTITY' ? '稍后处理' : '返回'));
                    final action = FilledButton(
                        key: const ValueKey('artist-submit'),
                        onPressed: enabled && ready ? submit : null,
                        child: Text(switch (mode) {
                          'IDENTITY' => '提交认证核对',
                          'AVATAR' => '建立数字人档案',
                          'LISTING' => '提交公开审核',
                          _ => '提交授权材料',
                        }));
                    if (constraints.maxWidth < 320 ||
                        MediaQuery.textScalerOf(c).scale(14) > 20) {
                      return Column(
                          mainAxisSize: MainAxisSize.min,
                          crossAxisAlignment: CrossAxisAlignment.stretch,
                          children: [back, const SizedBox(height: 10), action]);
                    }
                    return Row(children: [
                      Expanded(child: back),
                      const SizedBox(width: 12),
                      Expanded(flex: 2, child: action),
                    ]);
                  })
                : FilledButton(
                    key: const ValueKey('artist-submit'),
                    onPressed: enabled && ready ? submit : null,
                    child: Text(mode == 'SYNC' ? '核对原订单与服务状态' : '提交本次办理'))));
  }
}
