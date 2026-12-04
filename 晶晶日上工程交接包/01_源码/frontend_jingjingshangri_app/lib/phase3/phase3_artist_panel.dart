import 'dart:typed_data';
import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';
import '../account/account_api.dart';
import '../account/account_session.dart';
import '../account/app_visual.dart';
import '../artists/artists_api.dart';
import '../artists/artists_files.dart';
import '../artists/artists_models.dart';
import '../artists/artists_widgets.dart';
import '../trade/trade_widgets.dart';
import 'phase3_api.dart';
import 'phase3_transfer_widget.dart';

class Phase3ArtistPanel extends StatefulWidget {
  const Phase3ArtistPanel({
    super.key,
    required this.session,
    required this.person,
    required this.avatar,
    required this.canManage,
  });
  final AccountSession session;
  final ArtistPerson person;
  final String avatar;
  final bool canManage;

  @override
  State<Phase3ArtistPanel> createState() => _Phase3ArtistPanelState();
}

class _Phase3ArtistPanelState extends State<Phase3ArtistPanel> {
  late final api = Phase3Api(widget.session);
  late final artists = ArtistsApi(widget.session);
  late final path = Phase3Api.artist(widget.person.id, widget.avatar);
  final source = TextEditingController();
  Map<String, dynamic>? foundation, group, services, replacement;
  List<Map<String, dynamic>> cards = [], cardGrants = [];
  List<ArtistRecord> looks = [], voices = [], grants = [];
  List<String> photos = [], document = [], video = [];
  final references = <String, String>{};
  String? look, voice, cardConsent, portraitConsent, error, cursor, portraitNotice;
  bool busy = false, loaded = false, advanceUpload = false;
  Phase3Command? pending;
  final previews = <String, Uint8List>{};

  bool get self => widget.person.owner == api.party;
  bool get editable =>
      widget.canManage &&
      widget.person.adultVerified &&
      !busy &&
      pending == null &&
      api.current;

  @override
  void initState() {
    super.initState();
    widget.session.addListener(checkScope);
    load();
  }

  @override
  void didUpdateWidget(Phase3ArtistPanel old) {
    super.didUpdateWidget(old);
    if (old.canManage != widget.canManage ||
        old.person.adultVerified != widget.person.adultVerified) {
      reset();
      if (!busy) load();
    }
  }

  void clearPreview([String? asset]) {
    if (asset != null) {
      final bytes = previews.remove(asset);
      if (bytes != null) MemoryImage(bytes).evict();
      return;
    }
    for (final bytes in previews.values) {
      MemoryImage(bytes).evict();
    }
    previews.clear();
  }

  void reset() {
    foundation = group = services = replacement = null;
    cards = [];
    cardGrants = [];
    looks = [];
    voices = [];
    grants = [];
    photos = [];
    document = [];
    video = [];
    references.clear();
    clearPreview();
    look = voice = cardConsent = portraitConsent = cursor = error = portraitNotice = null;
    source.clear();
    pending = null;
    loaded = false;
  }

  void checkScope() {
    if (mounted && !api.current) setState(reset);
  }

  @override
  void dispose() {
    widget.session.removeListener(checkScope);
    clearPreview();
    source.dispose();
    super.dispose();
  }

  Future<void> run(Future<void> Function() work) async {
    if (busy || !api.current) return;
    setState(() {
      busy = true;
      error = null;
    });
    try {
      await work();
    } on AccountError catch (e) {
      if (!mounted || !api.current) return;
      setState(() {
        clearPreview();
        if ([401, 403, 404, 412, 428].contains(e.status)) reset();
        error = [412, 428].contains(e.status)
            ? '记录版本已变化。请重新读取并核对原材料。'
            : '${artistError(e, writing: pending != null)}（${e.code}）';
      });
    } catch (_) {
      if (mounted && api.current) {
        setState(() {
          clearPreview();
          error = '读取或办理未完成，请核对原记录。';
        });
      }
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  Future<void> load() => run(() async {
        clearPreview();
        final base = await api.read('$path/foundation');
        if (!mounted || !api.current) return;
        setState(() {
          foundation = base.isEmpty ? null : base;
          look = base['look_version_id'] as String?;
          voice = base['voice_version_id'] as String?;
          loaded = true;
        });
        if (!widget.canManage) return;
        final current = await api.read('$path/portraits');
        final page = await api.read('$path/card-imports');
        final readiness = await api.read('/api/v1/artists/phase3/services');
        final variants = await Future.wait([
          for (final kind in ['LOOK', 'VOICE', if (self) 'CONSENT'])
            artists.allRecords(widget.person.id, kind),
        ]);
        if (!mounted || !api.current || !widget.canManage) return;
        final now = DateTime.now();
        setState(() {
          observeGroup(current);
          cards = (page['items'] as List).map(phase3Map).toList();
          cursor = page['next_cursor'] as String?;
          services = readiness;
          looks = variants[0].where(versionApplies).toList();
          voices = variants[1].where(versionApplies).toList();
          cardGrants = (page['archive_grants'] as List? ?? [])
              .map(phase3Map)
              .where((grant) =>
                  artistId(grant['id']) &&
                  grant['valid_until'] is String &&
                  (DateTime.tryParse(grant['valid_until'])?.isAfter(now) ?? false))
              .toList();
          grants = (self ? variants[2] : const <ArtistRecord>[])
              .where((r) =>
                  (r.avatarId == null || r.avatarId == widget.avatar) &&
                  r.status == 'APPROVED' &&
                  !DateTime.parse(r.data['valid_from']).isAfter(now) &&
                  DateTime.parse(r.data['valid_until']).isAfter(now))
              .toList();
        });
      });

  bool versionApplies(ArtistRecord record) =>
      record.avatarId == widget.avatar && record.status == 'RECORDED';

  Iterable<ArtistRecord> rights(String purpose) => grants.where((r) =>
      (r.data['features'] as List).contains('FACE') &&
      (r.data['purposes'] as List).contains(purpose) &&
      (purpose != 'PRIVATE_ARCHIVE' ||
          r.data['grantee_party_id'] == widget.person.owner));

  Future<void> more() => run(() async {
        final next = cursor;
        if (next == null) return;
        final page = await api.read('$path/card-imports', cursor: next);
        if (!mounted || !api.current) return;
        setState(() {
          cards = {
            for (final row in [
              ...cards,
              ...(page['items'] as List).map(phase3Map)
            ])
              row['id']: row
          }.values.toList();
          cursor = page['next_cursor'] as String?;
        });
      });

  List<String> replaceable(Map<String, dynamic>? current) => [
        if (self)
          for (final position in (current?['replaceable_positions'] as List? ?? []))
            if (position is String && phase3Positions.containsKey(position))
              position,
      ];

  void observeGroup(Map<String, dynamic> current) {
    if (group?['id'] != current['id'] ||
        group?['object_version'] != current['object_version'] ||
        group?['status'] != current['status']) {
      references.clear();
      clearPreview();
    }
    group = current.isEmpty ? null : current;
  }

  Future<void> write(Phase3Command operation) => run(() async {
        final retry = identical(pending, operation);
        final groupPath = '$path/portraits';
        final versionedPortrait = operation.path.startsWith('$groupPath/');
        if (versionedPortrait) {
          final id = group?['id'];
          final current = await api.read(groupPath);
          if (!mounted || !api.current || !self || !widget.canManage ||
              !widget.person.adultVerified) {
            return;
          }
          setState(() => observeGroup(current));
          if (current['id'] == null || current['id'] != id ||
              current['avatar_id'] != widget.avatar ||
              current['person_id'] != widget.person.id) {
            setState(() => pending = null);
            throw const AccountError(409, 'PORTRAIT_SCOPE_CHANGED');
          }
          if (!retry && (operation.version != phase3Version(current) ||
              (operation.path.endsWith('/resume') && current['status'] != 'WAITING_SERVICE') ||
              (operation.path.endsWith('/supplements') &&
                  !((operation.body['reference_assets'] as Map).keys.every(replaceable(current).contains))))) {
            throw const AccountError(409, 'PORTRAIT_STATE_CHANGED');
          }
        }
        setState(() {
          pending = operation;
          if (versionedPortrait) portraitNotice = null;
        });
        try {
          final result = await api.write(operation);
          if (!mounted || !api.current || !widget.canManage) return;
          phase3Version(result);
          setState(() {
            pending = null;
            clearPreview();
            if (operation.path.endsWith('/foundation')) {
              foundation = result;
            } else if (operation.path == groupPath || versionedPortrait) {
              observeGroup(result);
              references.clear();
              if (operation.path.endsWith('/supplements')) {
                portraitNotice = '已补交参考图。本次操作只更新参考资料。';
              } else if (operation.path.endsWith('/resume') && result['status'] == 'WAITING_SERVICE') {
                portraitNotice = '原任务仍在等待服务条件。';
              }
            } else {
              cards = [result, ...cards.where((r) => r['id'] != result['id'])];
              resetCard();
            }
          });
        } on AccountError catch (e) {
          if (mounted && api.current && !e.uncertain) {
            setState(() => pending = null);
          }
          rethrow;
        }
      });

  void save() {
    if (!editable || look == null || voice == null) return;
    write(Phase3Command('$path/foundation', 'PUT',
        {'look_version_id': look, 'voice_version_id': voice},
        version: foundation == null ? 0 : phase3Version(foundation!)));
  }

  void requestPortraits() {
    if (!editable || !self || group != null || !readyToRequest) return;
    write(Phase3Command('$path/portraits', 'POST', {
      'reference_assets': Map<String, String>.from(references),
      'consent_id': portraitConsent,
    }));
  }

  void updatePortrait(String action) {
    final current = group;
    if (!editable || !self || current == null) return;
    final body = <String, dynamic>{};
    if (action == 'resume') {
      if (current['status'] != 'WAITING_SERVICE') return;
    } else {
      if (references.isEmpty || !references.keys.every(replaceable(current).contains)) return;
      body['reference_assets'] = Map<String, String>.from(references);
    }
    write(Phase3Command('$path/portraits/$action', 'POST', body,
        version: phase3Version(current)));
  }

  bool get readyToRequest =>
      foundation?['status'] == 'READY' &&
      references.length == 3 &&
      references.values.toSet().length == 3 &&
      portraitConsent != null;

  void supplement(Map<String, dynamic> card) => setState(() {
        final data = phase3Map(card['material']);
        replacement = card;
        photos = List<String>.from(data['photo_asset_ids'] as List);
        document = [
          if (data['document_asset_id'] != null)
            data['document_asset_id'] as String
        ];
        video = [
          if (data['display_video_asset_id'] != null)
            data['display_video_asset_id'] as String
        ];
        cardConsent = data['consent_id'] as String?;
        source.text = data['source_note'] as String;
      });

  void resetCard() {
    replacement = null;
    photos = [];
    document = [];
    video = [];
    source.clear();
    cardConsent = null;
  }

  void submitCard() {
    if (!editable ||
        photos.isEmpty ||
        cardConsent == null ||
        source.text.trim().isEmpty) {
      return;
    }
    write(Phase3Command('$path/card-imports', 'POST', {
      'photo_asset_ids': List<String>.from(photos),
      'document_asset_id': document.firstOrNull,
      'display_video_asset_id': video.firstOrNull,
      'consent_id': cardConsent,
      'source_note': source.text.trim(),
      if (replacement != null)
        'replacement': {
          'record_id': replacement!['id'],
          'object_version': phase3Version(replacement!),
        },
    }));
  }

  Future<void> readPortrait(String asset, {bool save = false}) => run(() async {
        if (!self || !widget.canManage || group?['status'] != 'DELIVERED')
          return;
        final version = phase3Version(group!);
        setState(() => clearPreview(asset));
        final bytes = await artists.download(widget.person, asset);
        if (!mounted ||
            !api.current ||
            !widget.canManage ||
            group?['object_version'] != version) return;
        if (save) {
          await FilePicker.saveFile(fileName: '定妆照-$asset.jpg', bytes: bytes);
        } else {
          setState(() => previews[asset] = bytes);
        }
      });

  Widget pick(String label, String? selected, Iterable<ArtistRecord> options,
      String Function(ArtistRecord) title, ValueChanged<String?> onChanged) {
    final list = options.toList();
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 8),
      child: DropdownButtonFormField<String>(
        key: ValueKey([label, selected, list.map((r) => r.id).join()].join()),
        initialValue: list.any((r) => r.id == selected) ? selected : null,
        isExpanded: true,
        decoration: InputDecoration(labelText: label),
        items: [
          for (final record in list)
            DropdownMenuItem(
                value: record.id,
                child: Text(title(record), overflow: TextOverflow.ellipsis))
        ],
        onChanged: editable ? onChanged : null,
      ),
    );
  }

  String variantTitle(ArtistRecord r) =>
      '${r.data['display_name']} · 第 ${r.data['revision']} 版';
  String rightTitle(ArtistRecord r) =>
      '${tradeDate(r.data['valid_until'])} · ${r.data['terms']}';

  Widget files(List<String> ids, List<String> allowed,
          ValueChanged<List<String>> change,
          {int maximum = 1, String? position}) =>
      ArtistFiles(
          key: position == null ? null : ValueKey((position, group?['object_version'])),
          api: artists,
          person: widget.person,
          purpose: 'AVATAR_MATERIAL',
          ids: ids,
          allowedMediaTypes: allowed,
          maxFiles: maximum,
          enabled: editable,
          portraitSlot: position == null ? null : '${widget.avatar}:$position',
          onChanged: change);

  Widget referenceFiles(String position) => files(
      [if (references[position] case final id?) id],
      ['image/jpeg'],
      (ids) => setState(() {
            if (ids.isEmpty) {
              references.remove(position);
            } else {
              references[position] = ids.single;
            }
          }),
      position: position);

  @override
  Widget build(BuildContext context) {
    if (!api.current) return const SizedBox.shrink();
    final current = group;
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      tradeSection('基础脸声资产', [
        if (busy) const LinearProgressIndicator(),
        Text(foundation == null
            ? (loaded ? '尚未归档基础脸声资产' : '读取基础资产状态')
            : '${phase3Label(foundation!['status'])} · 第 ${foundation!['object_version']} 版'),
        const Text('用真实照片、本人声音及对应的私档授权建立免费基础资产。'),
        if (error != null) appNotice(error!),
        if (pending != null)
          tradeButton('恢复原材料、请求编号及版本', busy ? null : () => write(pending!),
              outline: true),
        tradeButton('刷新数字人资料', busy || pending != null ? null : load,
            outline: true),
        if (widget.canManage) ...[
          pick('已保存的造型版本', look, looks, variantTitle,
              (id) => setState(() => look = id)),
          pick('已保存的声音版本', voice, voices, variantTitle,
              (id) => setState(() => voice = id)),
          tradeButton('归档真实脸声版本',
              !editable || look == null || voice == null ? null : save),
          tradeButton(
              '保存造型或声音版本',
              !editable
                  ? null
                  : () async {
                      await Navigator.pushNamed(
                          context,
                          artistFormRoute('VARIANT',
                              personId: widget.person.id,
                              avatarId: widget.avatar));
                      if (mounted) await load();
                    },
              outline: true),
          if (self)
            tradeButton(
                '查看或办理本人授权',
                !editable
                    ? null
                    : () async {
                        await Navigator.pushNamed(
                            context,
                            artistFormRoute('CONSENT',
                                personId: widget.person.id,
                                avatarId: widget.avatar));
                        if (mounted) await load();
                      },
                outline: true),
        ],
      ]),
      if (widget.canManage)
        tradeSection('免费定妆照', [
          const Text('标准棚拍 · 正面半身、正面全身、90° 侧面头肩'),
          if (portraitNotice != null) appNotice(portraitNotice!),
          if (services != null)
            Text('图片生成 · ${phase3Label(services!['image_generation'])}'),
          if (current != null) ...[
            Text(
                '${phase3Label(current['status'])} · 来源版本 ${current['source_version']}'),
            for (final row in (current['slots'] as List).map(phase3Map)) ...[
              Text(
                  '${phase3Positions[row['position']]} · ${phase3Label(row['state'])} · ${(row['attempts'] as List).length} 次记录'),
              if (self &&
                  current['status'] == 'DELIVERED' &&
                  row['candidate_asset_id'] is String) ...[
                if (row['candidate_asset_id'] == current['suggested_cover_asset_id'])
                  const Text('私有建议封面'),
                if (previews[row['candidate_asset_id']] case final bytes?)
                  Image.memory(bytes,
                      fit: BoxFit.contain,
                      height: 220,
                      semanticLabel: phase3Positions[row['position']]),
                tradeButton('读取${phase3Positions[row['position']]}',
                    busy ? null : () => readPortrait(row['candidate_asset_id']),
                    outline: true),
                tradeButton(
                    '重新核权并保存',
                    busy
                        ? null
                        : () =>
                            readPortrait(row['candidate_asset_id'], save: true),
                    outline: true),
                if (previews.containsKey(row['candidate_asset_id']))
                  tradeButton(
                      '关闭预览',
                      () => setState(
                          () => clearPreview(row['candidate_asset_id'])),
                      outline: true),
              ],
            ],
            for (final position in replaceable(current)) ...[
              Text('替换${phase3Positions[position]}参考图'),
              referenceFiles(position),
            ],
            if (replaceable(current).isNotEmpty)
              tradeButton('提交已选参考图补件',
                  editable && references.isNotEmpty ? () => updatePortrait('supplements') : null),
            if (self && current['status'] == 'WAITING_SERVICE')
              tradeButton('核对原任务并继续', editable ? () => updatePortrait('resume') : null,
                  outline: true),
            tradeButton('联系平台反馈本组结果',
                busy ? null : () => Navigator.pushNamed(context, '/support'),
                outline: true),
          ] else if (self) ...[
            const Text(
                '选择三个不同位置的真人照片。JPEG 参考副本长边不超过 3072 像素、每张不超过 8 MiB。原文件保留在设备上。'),
            for (final position in phase3Positions.entries) ...[
              Text(position.value),
              referenceFiles(position.key),
            ],
            pick('本人另行生成授权', portraitConsent, rights('NEW_GENERATION'),
                rightTitle, (id) => setState(() => portraitConsent = id)),
            tradeButton('申请一组免费定妆照',
                editable && readyToRequest ? requestPortraits : null),
          ] else
            const Text('定妆照申请由艺人本人确认。'),
        ]),
      if (widget.canManage)
        tradeSection('已有模卡与展示材料', [
          for (final card in cards) ...[
            Text(
                '${phase3Label(card['status'])} · 第 ${card['object_version']} 版 · ${card['material']['source_note']}'),
            if (card['review_note'] != null) Text('${card['review_note']}'),
            if (card['status'] == 'NEEDS_MATERIAL')
              tradeButton('补充这份原模卡', editable ? () => supplement(card) : null,
                  outline: true),
          ],
          if (cursor != null)
            tradeButton('读取更多模卡', busy ? null : more, outline: true),
          ExpansionTile(
            title: const Text('提交已有模卡'),
            children: [
              if (replacement != null)
                Text('补件绑定原记录第 ${replacement!['object_version']} 版'),
              const Text('原照片'),
              files(photos, ['image/jpeg', 'image/png'],
                  (ids) => setState(() => photos = ids),
                  maximum: 12),
              const Text('模卡 PDF（可选）'),
              files(document, ['application/pdf'],
                  (ids) => setState(() => document = ids)),
              const Text('已有展示短片（可选）'),
              files(video, ['video/mp4'], (ids) => setState(() => video = ids)),
              TextButton(
                  onPressed: editable
                      ? () => setState(() => advanceUpload = !advanceUpload)
                      : null,
                  child: Text(advanceUpload ? '关闭高级媒体上传' : '上传大文件或其他支持格式')),
              if (advanceUpload) ...[
                for (final kind in [
                  'ARTIST_PHOTO',
                  'ARTIST_CARD',
                  'ARTIST_SHOWREEL'
                ])
                  ExpansionTile(
                      title: Text({
                        'ARTIST_PHOTO': '真人照片',
                        'ARTIST_CARD': '模卡 PDF',
                        'ARTIST_SHOWREEL': '展示短片'
                      }[kind]!),
                      children: [
                        Phase3TransferForm(
                            key: ValueKey(kind),
                            api: api,
                            target: widget.person.id,
                            purpose: kind,
                            enabled: editable,
                            onFile: (id) => setState(() {
                                  if (kind == 'ARTIST_CARD') document = [id];
                                  if (kind == 'ARTIST_SHOWREEL') video = [id];
                                  if (kind == 'ARTIST_PHOTO' &&
                                      photos.length < 12 &&
                                      !photos.contains(id)) {
                                    photos = [...photos, id];
                                  }
                                }))
                      ]),
              ],
              DropdownButtonFormField<String>(
                  key: ValueKey([cardConsent, ...cardGrants.map((g) => g['id'])].join()),
                  initialValue: cardGrants.any((g) => g['id'] == cardConsent)
                      ? cardConsent
                      : null,
                  isExpanded: true,
                  decoration: const InputDecoration(labelText: '本人私档授权'),
                  items: [
                    for (final grant in cardGrants)
                      DropdownMenuItem(
                          value: grant['id'] as String,
                          child: Text('有效至 ${tradeDate(grant['valid_until'])}')),
                  ],
                  onChanged: editable ? (id) => setState(() => cardConsent = id) : null),
              TextField(
                  controller: source,
                  maxLength: 2000,
                  maxLines: 3,
                  enabled: editable,
                  decoration: const InputDecoration(labelText: '真实来源与许可说明'),
                  onChanged: (_) => setState(() {})),
              tradeButton(
                  replacement == null ? '提交模卡独立审验' : '提交原记录补件',
                  editable &&
                          photos.isNotEmpty &&
                          cardConsent != null &&
                          source.text.trim().isNotEmpty
                      ? submitCard
                      : null),
              tradeButton('清空模卡表单', editable ? () => setState(resetCard) : null,
                  outline: true),
            ],
          ),
        ]),
    ]);
  }
}
