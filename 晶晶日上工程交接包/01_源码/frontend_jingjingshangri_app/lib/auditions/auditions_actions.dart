import '../phase3/phase3_api.dart';
import '../phase3/phase3_transfer_widget.dart';
import '../account/account_theme.dart';
import 'auditions_visual.dart';
import 'package:flutter/material.dart';
import '../account/account_api.dart';
import '../account/account_session.dart';
import '../account/app_visual.dart';
import '../artists/artists_api.dart';
import '../stock/v5_support.dart';
import '../supply/supply_api.dart';
import '../supply/supply_files.dart';
import '../trade/trade_widgets.dart';
import 'auditions_api.dart';
import 'auditions_models.dart';

class AuditionActionPage extends StatefulWidget {
  const AuditionActionPage(
      {super.key,
      required this.session,
      required this.id,
      required this.action});
  final AccountSession session;
  final String id, action;
  @override
  State<AuditionActionPage> createState() => _AuditionActionPageState();
}

class _AuditionActionPageState extends State<AuditionActionPage> {
  late AuditionsApi api;
  final deliveryFormKey = GlobalKey<V5FormState>();
  final photos = <Map<String, dynamic>>[], videos = <Map<String, dynamic>>[];
  int readTicket = 0;
  late (int, String?) identity;
  AuditionRecord? record;
  String? error;
  bool busy = false;
  final consents = <String, String>{},
      versions = <String, String>{'NEW': '首次私人造型版本'};
  static const titles = {
    'decision': '接受或拒绝本次邀约',
    'travel': '记录真实出发与到场',
    'delivery': '提交本次试镜取样',
    'cancel': '取消、争议或安全离场',
    'dispute-evidence': '为本次争议补交私有依据',
    'reschedule': '按原订单申请改期',
    'reschedule-response': '回复本次改期',
    'contact': '本次联系卡另行同意',
    'support': '请平台客服加入',
    'supplements': '已付款试镜的独立补差',
    'baseplate': '本人另给私人归档同意'
  };
  @override
  void initState() {
    super.initState();
    api = AuditionsApi(widget.session);
    identity = (widget.session.epoch, widget.session.partyId);
    widget.session.addListener(_sessionChanged);
    load();
  }

  void _sessionChanged() {
    final next = (widget.session.epoch, widget.session.partyId);
    if (identity == next) return;
    identity = next;
    readTicket++;
    photos.clear();
    videos.clear();
    consents.clear();
    versions..clear()..addAll({'NEW': '首次私人造型版本'});
    if (!mounted) return;
    setState(() {
      record = null;
      error = null;
      busy = false;
    });
    if (widget.session.isLoggedIn && !api.denied) load();
  }

  @override
  void didUpdateWidget(covariant AuditionActionPage oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.session != widget.session) {
      oldWidget.session.removeListener(_sessionChanged);
      api = AuditionsApi(widget.session);
      identity = (widget.session.epoch, widget.session.partyId);
      widget.session.addListener(_sessionChanged);
    }
    if (oldWidget.session != widget.session ||
        oldWidget.id != widget.id ||
        oldWidget.action != widget.action) {
      readTicket++;
      record = null;
      photos.clear();
      videos.clear();
      consents.clear();
    versions..clear()..addAll({'NEW': '首次私人造型版本'});
      load();
    }
  }

  @override
  void dispose() {
    readTicket++;
    widget.session.removeListener(_sessionChanged);
    super.dispose();
  }

  void _clearDeliverySelection() {
    final form = deliveryFormKey.currentState;
    if (form != null) {
      form.change('photos', '');
      form.change('videos', '');
      form.change('consent_id', '');
    }
  }

  Future<List<List<Map<String, dynamic>>>> _deliveryChoices(AuditionRecord r) =>
      Future.wait(['PHOTO', 'VIDEO', 'CONSENT']
          .map((kind) => api.deliveryOptions(r, kind)));

  Future<int?> load({bool propagateError = false}) async {
    final ticket = ++readTicket,
        epoch = widget.session.epoch,
        party = widget.session.partyId;
    bool current() =>
        mounted &&
        ticket == readTicket &&
        epoch == widget.session.epoch &&
        party == widget.session.partyId;
    setState(() {
      busy = true;
      error = null;
    });
    try {
      if (!titles.containsKey(widget.action)) {
        throw const AccountError(400, 'INVALID_ACTION');
      }
      final r = await api.record(widget.id);
      if (!current()) return null;
      if (r.kind != 'BOOKING') throw const AccountError(400, 'INVALID_ACTION');
      if (widget.action == 'baseplate' &&
          widget.session.party?['kind'] != 'PERSON') {
        throw const AccountError(403, 'ARTIST_PERSONAL_CONFIRMATION_REQUIRED');
      }
      if (widget.action == 'delivery') {
        setState(() {
          record = r;
          photos.clear();
          videos.clear();
          consents.clear();
    versions..clear()..addAll({'NEW': '首次私人造型版本'});
        });
        final choices = await _deliveryChoices(r);
        if (!current()) return null;
        setState(() {
          photos.addAll(choices[0]);
          videos.addAll(choices[1]);
          for (final c in choices[2]) {
            consents[c['id']] =
                '本次取样授权 · 截止 ${zonedTradeDate(c['valid_until'])} · ${c['id'].toString().substring(28)}';
          }
        });
        final form = deliveryFormKey.currentState;
        if (form != null) {
          final selectedPhotos = v5InputIds(form.values['photos'] ?? '');
          final selectedVideos = v5InputIds(form.values['videos'] ?? '');
          if (selectedPhotos
                  .any((id) => !photos.any((item) => item['id'] == id)) ||
              selectedVideos
                  .any((id) => !videos.any((item) => item['id'] == id)) ||
              (form.values['consent_id'] != null &&
                  !consents.containsKey(form.values['consent_id']))) {
            _clearDeliverySelection();
          }
        }
      } else if (widget.action == 'baseplate') {
        final artists = ArtistsApi(widget.session),
            person = await artists.person(r.data['offer']['person_id']);
        if (!current()) return null;
        consents.clear();
    versions..clear()..addAll({'NEW': '首次私人造型版本'});
        if (person.person.owner == widget.session.partyId) {
          for (final c in (await artists.allRecords(
                  person.person.id, 'CONSENT'))
              .where((c) =>
                  c.status == 'APPROVED' &&
                  c.avatarId == r.data['offer']['avatar_id'] &&
                  (c.data['purposes'] as List).contains('PRIVATE_ARCHIVE') &&
                  c.data['grantee_party_id'] == person.person.owner &&
                  DateTime.parse(c.data['valid_from'])
                      .isBefore(DateTime.now()) &&
                  DateTime.parse(c.data['valid_until'])
                      .isAfter(DateTime.now()))) {
            consents[c.id] = c.data['terms'];
          }
          for (final v in (await artists.allRecords(person.person.id, 'LOOK'))
              .where((v) => v.avatarId == r.data['offer']['avatar_id'])) {
            versions[v.id] = v.data['display_name'];
          }
        }
      }
      if (current()) setState(() => record = r);
      return r.version;
    } on AccountError catch (e) {
      if (current()) {
        if (widget.action == 'delivery') {
          photos.clear();
          videos.clear();
          consents.clear();
    versions..clear()..addAll({'NEW': '首次私人造型版本'});
          _clearDeliverySelection();
        }
        setState(() => error = v5Error(e));
      }
      if (propagateError) rethrow;
      return null;
    } finally {
      if (current()) setState(() => busy = false);
    }
  }

  Future<void> _refreshDelivery() async {
    final form = deliveryFormKey.currentState;
    if (form != null && !await form.confirmDiscardChanges()) return;
    if (mounted) await load();
  }

  Future<void> _recheckDelivery(
      Map<String, dynamic> body, AuditionRecord r) async {
    final epoch = widget.session.epoch, party = widget.session.partyId;
    try {
      final choices = await _deliveryChoices(r);
      api.check(epoch, party);
      final d = v5Map(body['delivery']);
      final photoIds = v5Ids(d['photos'], max: 30),
          videoIds = v5Ids(d['videos'], max: 5);
      if (photoIds.any((id) => !choices[0].any((v) => v['id'] == id)) ||
          videoIds.any((id) => !choices[1].any((v) => v['id'] == id)) ||
          !choices[2].any((v) => v['id'] == d['consent_id'])) {
        throw const AccountError(409, 'AUDITION_DELIVERY_OPTIONS_CHANGED');
      }
    } on AccountError catch (e) {
      if (mounted &&
          epoch == widget.session.epoch &&
          party == widget.session.partyId) {
        setState(() {
          photos.clear();
          videos.clear();
          consents.clear();
    versions..clear()..addAll({'NEW': '首次私人造型版本'});
        });
        _clearDeliverySelection();
      }
      if (e.status == 0 || e.status >= 500) {
        throw const AccountError(409, 'AUDITION_DELIVERY_READ_FAILED');
      }
      rethrow;
    }
  }

  Map<String, dynamic> body(Map<String, dynamic> v, AuditionRecord r) {
    final a = widget.action;
    if (a == 'decision') {
      return {'decision': v['decision'], 'reason': v['reason']};
    }
    if (a == 'travel') {
      if (v['actual'] != true) {
        throw const AccountError(400, 'INVALID_TRAVEL_ACTION');
      }
      final evidence = v5InputIds(v['evidence_asset_ids'] ?? '');
      if (evidence.isEmpty) {
        throw const AccountError(400, 'AUDITION_TRAVEL_EVIDENCE_REQUIRED');
      }
      return {
        'action': v['action'],
        'evidence_asset_ids': evidence
      };
    }
    if (a == 'delivery') {
      final photos = v5InputIds(v['photos'] ?? ''),
          videos = v5InputIds(v['videos'] ?? '');
      if (photos.length != r.data['rules']['photo_count'] ||
          videos.length != r.data['rules']['video_count'] ||
          <dynamic>{...photos, ...videos}.length !=
              photos.length + videos.length) {
        throw const AccountError(400, 'AUDITION_DELIVERY_COUNT_MISMATCH');
      }
      if (!consents.containsKey(v['consent_id']) ||
          photos.any((id) => !this.photos.any((item) => item['id'] == id)) ||
          videos.any((id) => !this.videos.any((item) => item['id'] == id))) {
        throw const AccountError(400, 'AUDITION_DELIVERY_OPTIONS_CHANGED');
      }
      return {
        'delivery': {
          'photos': photos,
          'videos': videos,
          'consent_id': v['consent_id']
        }
      };
    }
    if (a == 'cancel') {
      return {
        'reason': v['reason'],
        'safety': v['safety'] == true,
        'evidence_asset_ids': v5InputIds(v['evidence_asset_ids'] ?? '')
      };
    }
    if (a == 'dispute-evidence') {
      final ids = v5InputIds(v['evidence_asset_ids'] ?? '');
      if (ids.isEmpty) throw const AccountError(400, 'AUDITION_EVIDENCE_REQUIRED');
      return {'evidence_asset_ids': ids};
    }
    if (a == 'reschedule') {
      return {
        'reason': v['reason'],
        'appointment': {
          'mode': r.data['appointment']['mode'],
          'city': v['city'],
          'venue': v['venue'],
          'address': v['address'],
          'purpose': v['purpose'],
          'starts_at': v5InputDate(v['starts_at']),
          'ends_at': v5InputDate(v['ends_at'])
        }
      };
    }
    if (a == 'reschedule-response') return {'decision': v['decision']};
    if (a == 'contact') {
      if (v['consent'] == true &&
          !RegExp(r'^1[3-9]\d{9}$').hasMatch('${v['phone']}')) {
        throw const AccountError(400, 'AUDITION_CONTACT_CONSENT_REQUIRED');
      }
      return {
        'name': v['name'],
        'phone': v['consent'] == true ? v['phone'] : null,
        'consent': v['consent'] == true
      };
    }
    if (a == 'support') return {'action': 'REQUEST'};
    if (a == 'supplements') {
      return {
        'title': v['title'],
        'terms': v['terms'],
        'amount_minor': v5InputMoney(v['amount']),
        'expires_at': v5InputDate(v['expires_at'])
      };
    }
    if (a == 'baseplate') {
      if (!consents.containsKey(v['consent_id'])) {
        throw const AccountError(400, 'AUDITION_SAMPLE_CONSENT_REQUIRED');
      }
      return {
        'consent_id': v['consent_id'],
        'previous_version_id':
            v['previous_version_id'] == 'NEW' ? null : v['previous_version_id'],
        'display_name': v['display_name']
      };
    }
    throw const AccountError(400, 'INVALID_ACTION');
  }

  List<V5Field> fields(AuditionRecord r) => switch (widget.action) {
        'decision' => [
            V5Field('decision', '本次接单选择',
                choices: {
                  'ACCEPT': '明确接受本次预约',
                  'DECLINE': r.directBooking ? '明确拒绝本次预约' : '明确拒绝，按原单申请退款'
                }),
            const V5Field('reason', '本次接拒说明', type: 'multiline')
          ],
        'travel' => [
            V5Field('action', '真实行程节点', choices: {
              if (r.status == 'ACCEPTED') 'DEPART': '现在记录实际出发',
              'ARRIVE': '现在记录实际到场'
            }),
            const V5Field('actual', '我确认这是真实发生的本次行程节点', type: 'bool')
          ],
        'delivery' => [
            V5Field('consent_id', '本人与本次买方的取样授权', choices: consents)
          ],
        'cancel' => const [
            V5Field('reason', '具体问题与双方情况', type: 'multiline'),
            V5Field('safety', '本次涉及安全离场或安全问题', type: 'bool', required: false)
          ],
        'dispute-evidence' => const [],
        'reschedule' => const [
            V5Field('city', '新城市'),
            V5Field('venue', '新正规场地'),
            V5Field('address', '新地址'),
            V5Field('starts_at', '新开始时间', type: 'datetime'),
            V5Field('ends_at', '新结束时间', type: 'datetime'),
            V5Field('purpose', '新行程实际用途', type: 'multiline'),
            V5Field('reason', '改期原因', type: 'multiline')
          ],
        'reschedule-response' => const [
            V5Field('decision', '另一方本次答复',
                choices: {'ACCEPT': '同意交给独立安全复核', 'DECLINE': '拒绝本次改期，保留原行程'})
          ],
        'contact' => const [
            V5Field('name', '本人愿意提供的联系人姓名'),
            V5Field('phone', '本次联系电话（撤回可留空）', required: false),
            V5Field('consent', '我同意在本单开放此联系卡；取消勾选表示撤回',
                type: 'bool', required: false)
          ],
        'support' => const [
            V5Field('confirmed', '我请求有权平台客服按本单资料加入处理', type: 'bool')
          ],
        'supplements' => const [
            V5Field('title', '具体补差事项'),
            V5Field('terms', '付款前明确的追加条件', type: 'multiline'),
            V5Field('amount', '本次独立补差金额（元，含相关费用）', type: 'money'),
            V5Field('expires_at', '补差约定截止（不得晚于本次试镜）', type: 'datetime')
          ],
        'baseplate' => [
            const V5Field('display_name', '本人私人造型名称'),
            V5Field('consent_id', '另给本人的私人归档同意', choices: consents),
            V5Field('previous_version_id', '本人的原造型版本', choices: versions)
          ],
        _ => const [],
      };
  bool deliverySelectionReady(AuditionRecord r) {
    final values = deliveryFormKey.currentState?.values;
    if (values == null) return false;
    final p = v5InputIds(values['photos'] ?? ''),
        v = v5InputIds(values['videos'] ?? '');
    return p.length == r.data['rules']['photo_count'] &&
        v.length == r.data['rules']['video_count'] &&
        {...p, ...v}.length == p.length + v.length &&
        p.every((id) => photos.any((item) => item['id'] == id)) &&
        v.every((id) => videos.any((item) => item['id'] == id));
  }

  bool allowed(AuditionRecord r) {
    final a = widget.action, buyer = r.buyer(api.owner()), d = r.data;
    return switch (a) {
      'decision' => !buyer && r.status == 'AWAITING_ACCEPTANCE',
      'travel' => !buyer &&
          ['ACCEPTED', 'DEPARTED'].contains(r.status) &&
          d['dispute'] == null &&
          d['reschedule'] == null,
      'delivery' => !buyer &&
          consents.isNotEmpty &&
          photos.length >= d['rules']['photo_count'] &&
          videos.length >= d['rules']['video_count'] &&
          d['fulfilled_at'] == null &&
          d['dispute'] == null &&
          d['reschedule'] == null &&
          (r.status == 'ARRIVED' ||
              r.status == 'DELIVERED' ||
              d['appointment']['mode'] == 'ONLINE_MATERIALS' &&
                  r.status == 'ACCEPTED'),
      'reschedule' => r.status == 'ACCEPTED' &&
          d['departed_at'] == null &&
          d['reschedule'] == null,
      'reschedule-response' => d['reschedule'] != null &&
          d['reschedule']['proposed_by'] != api.owner() &&
          d['reschedule']['other_confirmed'] != true,
      'contact' => r.conversation == 'OPEN',
      'supplements' => !buyer &&
          r.status == 'ACCEPTED' &&
          d['paid_at'] != null &&
          d['departed_at'] == null &&
          d['reschedule'] == null,
      'baseplate' => !buyer &&
          widget.session.party?['kind'] == 'PERSON' &&
          consents.isNotEmpty &&
          d['delivery'] != null &&
          d['baseplate_id'] == null,
      'cancel' => d['dispute'] == null && ![
            'CANCELLED',
            'REJECTED',
            'REFUND_REQUIRED',
            'REFUNDED',
            'PARTIAL_REFUND_SETTLED'
          ].contains(r.status) &&
          (d['order_id'] == null || d['paid_at'] != null),
      'dispute-evidence' => r.status == 'DISPUTED' &&
          [r.raw['owner_party_id'], r.raw['counterparty_id'], d['dispute']?['owner_party_id']]
              .contains(widget.session.partyId),
      'support' => true,
      _ => false
    };
  }

  @override
  Widget build(BuildContext context) {
    final r = record, a = widget.action;
    return V5Frame(api: api, title: titles[a] ?? '本单办理', children: [
      tradeHeading(a == 'delivery' ? '提交试镜素材' : titles[a] ?? '本单办理',
          eyebrow: '原订单内 / 每次选择单独确认', fontSize: 28),
      V5RecoveryPanel(
          api: api,
          label: api.recoveryLabel,
          restore: api.restoreOperation,
          onRestored: (r) => Navigator.pushReplacementNamed(
              context, '/auditions/booking?bookingId=${widget.id}')),
      if (busy) const LinearProgressIndicator(),
      if (error != null) appNotice(error!),
      if (a == 'delivery' && r == null && error != null)
        tradeButton('重新读取本预约材料与授权', busy ? null : _refreshDelivery,
            outline: true),
      if (r != null) ...[
        auditionGuide(r.stageLabel, auditionNextStep(r), label: '原单办理'),
        tradeSection(r.title, [
          tradeFact('当前真实状态', r.stageLabel),
          tradeFact('原约定一口价', v5Money(r.data['offer']['unit_minor'])),
          tradeFact('本次时间',
              '${zonedTradeDate(r.data['appointment']['starts_at'])} 至 ${zonedTradeDate(r.data['appointment']['ends_at'])}')
        ]),
        if (a == 'delivery') ...[
          tradeButton('重新读取本预约材料与授权', busy ? null : _refreshDelivery,
              outline: true),
          appNotice('材料须先由本人上传并关联到艺人；本次选择不授予后续出演或商用权。'),
          tradeButton('前往艺人素材管理', () => Navigator.pushNamed(context, '/artists'), outline: true),
          tradeSection('本单默认交付规则', [
            tradeFact('照片', '${r.data['rules']['photo_count']} 张'),
            tradeFact('视频', '${r.data['rules']['video_count']} 段'),
            tradeFact('验收期限',
                '${r.data['rules']['acceptance_policy'] == 'CONTRACT_20261029' ? '交付审核通过起' : '明确收讫后'} ${r.data['rules']['acceptance_hours']} 小时'),
            tradeFact('本单真人档案', r.data['offer']['person_id']),
            const Text('本页只提交本次试镜取样。私人造型归档须由本人另给同意，不随选择或交付自动建立。',
                style: TextStyle(fontSize: 12, color: AccountTheme.muted, height: 1.6)),
          ]),
          if (consents.isEmpty) appNotice('当前没有本预约可用的取样授权，请核对本人、买方与授权状态后重新读取。')
        ],
        if (!widget.session.isOwner &&
            ['travel', 'cancel', 'delivery'].contains(a))
          appNotice('机构成员需同时具有本艺人试镜及材料管理权限；选择不授予原文件下载权。'),
        if (a == 'cancel')
          appNotice(
              r.directBooking
                  ? '如需取消或提出争议，请说明原因。费用由双方按合同处理，平台不代收或退款。'
                  : '出发前按原单申请退款；出发、到场或已交取样后进入争议，暂停计时，由独立客服核定。申请不等于退款到账，安全离场不自动处罚。'),
        if (a == 'dispute-evidence')
          appNotice('补交材料会关联当前争议并保留原记录；文件仅供获准独立客服核对。'),
        if (a == 'reschedule') appNotice('须由另一方明确确认，再由独立人员安全复核。完成两步前不改写原行程。'),
        if (a == 'baseplate') ...[
          appNotice('造型底板归艺人本人，仅在本人另给私人归档同意后保存。机构代表权不能替代本人同意；不自动授予买方或后续参演、发行、重新生成权。'),
          tradeButton('暂不关联，返回本次试镜',
              busy || api.pendingOperations.isNotEmpty ? null
                  : () => Navigator.pop(context), outline: true),
        ],
        if (!allowed(r))
          appNotice('当前记录不满足本项办理条件。保留本页输入，按最新原记录核对；不通过更改技术编号绕过。'),
        if (a == 'delivery' && allowed(r) && widget.session.partyId != null &&
            v5Id(r.data['offer']['person_id']))
          ExpansionTile(
            title: const Text('上传本次私有试镜取样视频'),
            maintainState: true,
            children: [Phase3TransferForm(
              key: ValueKey((widget.session.epoch, r.id)),
              api: Phase3Api(widget.session), target: r.data['offer']['person_id'],
              purpose: 'AUDITION_VIDEO', enabled: !busy && api.pendingOperations.isEmpty,
              onFile: (_) => load(),
            )],
          ),
        V5Form(
            actionInFooter: a == 'delivery',
            key: a == 'delivery' ? deliveryFormKey : ValueKey('${r.id}:$a'),
            api: api,
            title: titles[a]!,
            action: titles[a]!,
            suffix: '/bookings/${r.id}/$a',
            version: r.version,
            canSubmit: allowed(r) && !busy &&
                (a != 'delivery' || deliverySelectionReady(r)),
            beforeSubmit:
                a == 'delivery' ? (body) => _recheckDelivery(body, r) : null,
            factsBuilder: a == 'dispute-evidence' ? (v) => [
              tradeFact('本次补交依据', v5InputIds(v['evidence_asset_ids'] ?? '').map((id) => id.substring(28)).join('、'))
            ] : a == 'delivery' ? (v) => [
              tradeFact('本次照片', v5InputIds(v['photos'] ?? '').map((id) => id.substring(28)).join('、')),
              tradeFact('本次视频', v5InputIds(v['videos'] ?? '').map((id) => id.substring(28)).join('、'))
            ] : null,
            initial: a == 'reschedule' ? v5Map(r.data['appointment']) : {},
            fields: fields(r),
            restore: (b) => a == 'delivery'
                ? {
                    ...v5Map(b['delivery']),
                    'photos': (b['delivery']['photos'] as List).join(', '),
                    'videos': (b['delivery']['videos'] as List).join(', ')
                  }
                : a == 'supplements'
                    ? {
                        ...b,
                        'amount':
                            '${(b['amount_minor'] as int) ~/ 100}.${((b['amount_minor'] as int) % 100).toString().padLeft(2, '0')}'
                      }
                    : a == 'baseplate'
                        ? {
                            ...b,
                            'previous_version_id':
                                b['previous_version_id'] ?? 'NEW'
                          }
                        : {
                            ...b,
                            'evidence_asset_ids':
                                ((b['evidence_asset_ids'] ?? []) as List)
                                    .join(', ')
                          },
            buildBody: (v) {
              if (a == 'support' && v['confirmed'] != true) {
                throw const AccountError(400, 'INVALID_ACTION');
              }
              return body(v, r);
            },
            parse: (d) {
              AuditionRecord(d,
                  kind: a == 'supplements' ? 'SUPPLEMENT' : 'BOOKING',
                  id: a == 'supplements' ? null : r.id,
                  parentId: a == 'supplements' ? r.id : null);
            },
            reload: () async {
              if (a == 'delivery' && api.pending('/bookings/${r.id}/delivery') != null) {
                return (await api.record(r.id)).version;
              }
              return load(propagateError: true);
            },
            onSuccess: (_) => Navigator.pushReplacementNamed(
                context, '/auditions/booking?bookingId=${r.id}'),
            extra: (v, set, enabled) => [
                  if (['travel', 'cancel', 'dispute-evidence'].contains(a))
                    tradeSection('本次私有证据', [
                      SupplyFiles(
                          api: SupplyApi(widget.session),
                          purpose: 'REVIEW_EVIDENCE',
                          ids: v5InputIds(v['evidence_asset_ids'] ?? ''),
                          enabled: enabled && widget.session.isOwner,
                          onChanged: (ids) =>
                              set('evidence_asset_ids', ids.join(', ')))
                    ]),
                  if (a == 'delivery') ...[
                    for (final choice in [
                      (
                        'photos',
                        '本次照片',
                        photos,
                        r.data['rules']['photo_count']
                      ),
                      ('videos', '本次视频', videos, r.data['rules']['video_count'])
                    ])
                      tradeSection('${choice.$2} · 已选 ${v5InputIds(v[choice.$1] ?? '').length} / ${choice.$4} 项', [
                        appNotice('按本订单保存的数量选择，选齐后才能提交；授权与文件可用性仍会在提交前重新核对。'),
                        if (choice.$3.isEmpty)
                          appNotice('当前没有获准使用的材料，请核对艺人素材及授权。'),
                        for (final item in choice.$3)
                          CheckboxListTile(
                              key: ValueKey(
                                  'audition-${choice.$1}-${item['id']}'),
                              contentPadding: EdgeInsets.zero,
                              title: Text(
                                  '${item['media_type']} · ${item['byte_size']} 字节 · ${item['id'].toString().substring(28)}'),
                              value: v5InputIds(v[choice.$1] ?? '')
                                  .contains(item['id']),
                              onChanged: enabled && !busy
                                  ? (checked) {
                                      final selected =
                                          v5InputIds(v[choice.$1] ?? '');
                                      if (checked == true) {
                                        if (selected.length >= choice.$4) return;
                                        selected.add(item['id']);
                                      } else {
                                        selected.remove(item['id']);
                                      }
                                      set(choice.$1, selected.join(', '));
                                      setState(() {});
                                    }
                                  : null)
                      ]),
                    Padding(
                        padding: const EdgeInsets.symmetric(vertical: 16),
                        child: Column(crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                          const Text('交付准备进度',
                              style: TextStyle(fontSize: 14, fontWeight: FontWeight.w600)),
                          const SizedBox(height: 10),
                          LinearProgressIndicator(
                              value: (r.data['rules']['photo_count'] + r.data['rules']['video_count']) > 0
                                  ? ((v5InputIds(v['photos'] ?? '').length + v5InputIds(v['videos'] ?? '').length) /
                                      (r.data['rules']['photo_count'] + r.data['rules']['video_count'])).clamp(0.0, 1.0).toDouble()
                                  : 0),
                          const SizedBox(height: 8),
                          Text('${v5InputIds(v['photos'] ?? '').length + v5InputIds(v['videos'] ?? '').length} / ${r.data['rules']['photo_count'] + r.data['rules']['video_count']} 项已选择',
                              style: const TextStyle(fontSize: 12, color: AccountTheme.muted)),
                          const Text('选择不等于交付成功；提交时仍需重新核验授权。',
                              style: TextStyle(fontSize: 12, color: AccountTheme.muted)),
                        ])),
                  ],
                ]),
      ]
    ]);
  }
}
