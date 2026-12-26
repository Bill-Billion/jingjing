import 'package:flutter/material.dart';
import '../account/account_api.dart';
import '../account/account_session.dart';
import '../account/app_visual.dart';
import '../account/account_theme.dart';
import '../artists/artists_api.dart';
import '../artists/artists_models.dart';
import '../stock/v5_support.dart';
import '../supply/supply_api.dart';
import '../supply/supply_files.dart';
import '../trade/trade_widgets.dart';
import 'notices_api.dart';
import 'notices_models.dart';

class NoticesSubmission extends StatefulWidget {
  const NoticesSubmission(
      {super.key,
      required this.session,
      required this.kind,
      this.noticeId,
      this.listingId});
  final AccountSession session;
  final String kind;
  final String? noticeId, listingId;
  @override
  State<NoticesSubmission> createState() => _NoticesSubmissionState();
}

class _NoticesSubmissionState extends State<NoticesSubmission> {
  late final api = NoticesApi(widget.session),
      artists = ArtistsApi(widget.session);
  final people = <ArtistPerson>[],
      rules = <NoticeRule>[],
      consents = <ArtistRecord>[];
  final delegatedRefs = <String, Map<String, dynamic>>{};
  final recipientNames = <String, String>{};
  var submissionFormKey = GlobalKey<V5FormState>();
  ArtistDetail? detail;
  NoticePublic? notice;
  NoticeRecord? source;
  Map<String, dynamic>? invitation;
  String? invitationRule;
  String? personId, avatarId, retainedConsentId, error;
  late String kind = widget.kind;
  bool busy = false, delegated = false, permitted = false;
  @override
  void initState() {
    super.initState();
    load();
  }

  Future<void> load() async {
    setState(() {
      busy = true;
      error = null;
      people.clear();
      rules.clear();
    });
    try {
      if (!submissionKinds.containsKey(widget.kind)) {
        throw const AccountError(400, 'NOTICE_SUBMISSION_INVALID');
      }
      if (widget.kind == 'INVITATION') {
        if (widget.listingId != null) {
          String? cursor;
          final seen = <String>{};
          do {
            final page = await api.rules(cursor: cursor);
            rules.addAll(page.items);
            cursor = page.cursor;
            if (cursor != null) v5Require(seen.add(cursor));
          } while (cursor != null);
        }
        if (widget.noticeId != null) {
          final r = await api.record(widget.noticeId!);
          if (r.kind != 'SUBMISSION' ||
              r.data['submission']['kind'] != 'INVITATION' ||
              r.raw['owner_party_id'] != api.owner()) {
            throw const AccountError(403, 'NOTICE_TARGET_MISMATCH');
          }
          source = r;
        }
      } else {
        if (widget.noticeId != null) {
          notice = await api.publicNotice(widget.noticeId!);
        }
        String? cursor;
        final seen = <String>{};
        do {
          final r = await artists.people(cursor: cursor);
          people.addAll(r.items);
          cursor = r.cursor;
          if (cursor != null) v5Require(seen.add(cursor));
        } while (cursor != null);
        cursor = null;
        seen.clear();
        do {
          final r = await api.rules(cursor: cursor);
          rules.addAll(r.items);
          cursor = r.cursor;
          if (cursor != null) v5Require(seen.add(cursor));
        } while (cursor != null);
      }
      if (mounted) setState(() {});
    } on AccountError catch (e) {
      if (mounted)
        setState(() {
          error = v5Error(e);
          people.clear();
          rules.clear();
          notice = null;
        });
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  bool get selectionLocked =>
      busy || api.writes > 0 || api.pendingOperations.isNotEmpty;

  Future<bool> confirmSelection() async {
    if (selectionLocked) return false;
    final epoch = widget.session.epoch, party = widget.session.partyId;
    if (!(await submissionFormKey.currentState?.confirmDiscardChanges() ??
        true)) {
      return false;
    }
    return mounted &&
        !selectionLocked &&
        epoch == widget.session.epoch &&
        party == widget.session.partyId;
  }

  bool effective(dynamic from, dynamic until) {
    final start = DateTime.tryParse('$from'), end = DateTime.tryParse('$until');
    final now = DateTime.now();
    return start != null &&
        end != null &&
        !start.isAfter(now) &&
        end.isAfter(now);
  }

  bool validConsent(ArtistRecord c, ArtistDetail d) =>
      c.personId == d.person.id &&
      d.avatars.any((a) => a.id == c.avatarId) &&
      c.status == 'APPROVED' &&
      (c.data['purposes'] as List).contains('COOPERATION_SUBMISSION') &&
      effective(c.data['valid_from'], c.data['valid_until']) &&
      (notice == null ||
          c.data['grantee_party_id'] == notice!.raw['owner_party_id']);

  bool validDelegated(Map<String, dynamic> c, ArtistDetail d) =>
      notice != null &&
      c['person_id'] == d.person.id &&
      d.avatars.any((a) => a.id == c['avatar_id']) &&
      c['target_party_id'] == notice!.raw['owner_party_id'] &&
      effective(c['valid_from'], c['valid_until']);

  Future<void> choose(String id) async {
    if (selectionLocked || (id == personId && detail != null)) return;
    if (!(await confirmSelection())) return;
    final epoch = widget.session.epoch, party = api.owner();
    setState(() {
      busy = true;
      error = null;
      personId = id;
      avatarId = null;
      retainedConsentId = null;
      submissionFormKey = GlobalKey<V5FormState>();
      detail = null;
      consents.clear();
      delegatedRefs.clear();
      recipientNames.clear();
      permitted = false;
    });
    try {
      final d = await artists.person(id);
      final actions = await artists.actions(d);
      final isDelegated = d.person.owner != party;
      final personal = <ArtistRecord>[];
      final refs = <String, Map<String, dynamic>>{};
      if (!isDelegated) {
        personal.addAll((await artists.allRecords(id, 'CONSENT'))
            .where((c) => validConsent(c, d)));
      } else if (notice != null) {
        for (final option in await api.submissionOptions(id, notice!.id)) {
          if (validDelegated(option, d)) {
            refs[option['consent_id']] = option;
          }
        }
      }
      final names = <String, String>{};
      final recipients = <String>{
        for (final c in personal) c.data['grantee_party_id'] as String,
        for (final c in refs.values) c['target_party_id'] as String,
      };
      // Do not guess a recipient name. Look up only the user-authorized party
      // references in the existing options, with the notice title as fallback.
      for (final id in recipients) {
        for (final entry in widget.session.parties) {
          final candidate = entry['party'];
          if (candidate is Map &&
              candidate['id'] == id &&
              candidate['display_name'] is String) {
            names[id] = candidate['display_name'];
          }
        }
        if (!names.containsKey(id)) {
          try {
            final record = await widget.session
                .read('/api/v1/directory/organizations/$id');
            if (record['party_id'] == id && record['display_name'] is String) {
              names[id] = record['display_name'];
            }
          } on AccountError {
            // Contract/consent identity stays exact even without a display name.
          }
        }
      }
      api.check(epoch, party);
      if (mounted) {
        setState(() {
          recipientNames.addAll(names);
          detail = d;
          delegated = isDelegated;
          consents.addAll(personal);
          delegatedRefs.addAll(refs);
          permitted = actions.contains('SUBMIT_COOPERATION');
          // A unique actual avatar is already identified by the person choice.
          // Never infer a recipient when no concrete notice was opened.
          if (d.avatars.length == 1) avatarId = d.avatars.single.id;
        });
      }
    } on AccountError catch (e) {
      if (mounted) setState(() => error = v5Error(e));
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  Future<void> chooseAvatar(String id) async {
    if (avatarId == id || selectionLocked || !(await confirmSelection()))
      return;
    if (!mounted || detail?.avatars.any((a) => a.id == id) != true) return;
    setState(() {
      avatarId = id;
      retainedConsentId = null;
      submissionFormKey = GlobalKey<V5FormState>();
    });
  }

  Map<String, String> consentChoices(ArtistDetail d) {
    String avatarName(String? id) =>
        d.avatars.where((a) => a.id == id).firstOrNull?.name ?? '原数字人';
    String period(dynamic from, dynamic until) =>
        '${artistWhen(from)} 至 ${artistWhen(until)}';
    String recipient(dynamic id) {
      if (recipientNames[id] != null) return recipientNames[id]!;
      if (notice != null) return '《${notice!.notice['title']}》发布方';
      final key = '$id';
      return '接收方编号末8位：${key.length > 8 ? key.substring(key.length - 8) : key}';
    }

    if (delegated) {
      return {
        for (final c in delegatedRefs.entries)
          if (c.value['avatar_id'] == avatarId && validDelegated(c.value, d))
            c.key: '${avatarName(avatarId)} · 本人已审合作授权\n'
                '接收方：${recipient(c.value['target_party_id'])}\n'
                '有效期：${period(c.value['valid_from'], c.value['valid_until'])}'
      };
    }
    return {
      for (final c in consents)
        if (c.avatarId == avatarId && validConsent(c, d))
          c.id: '${avatarName(avatarId)} · 合作投稿\n'
              '接收方：${recipient(c.data['grantee_party_id'])}\n'
              '授权内容：${(c.data['features'] as List).map((v) => artistFeatures[v] ?? v).join('、')}\n'
              '地区：${(c.data['territories'] as List).join('、')}\n'
              '有效期：${period(c.data['valid_from'], c.data['valid_until'])}\n'
              '${c.data['terms']}'
    };
  }

  Future<void> showKindPicker() async {
    if (selectionLocked) return;
    final epoch = widget.session.epoch, party = widget.session.partyId;
    final selected = await showModalBottomSheet<String>(
      context: context,
      backgroundColor: AccountTheme.surface,
      builder: (sheetContext) => AccountTheme(
          plaza: true,
          child: SafeArea(
            child: SingleChildScrollView(
                child: Column(mainAxisSize: MainAxisSize.min, children: [
              const Padding(
                  padding: EdgeInsets.all(16),
                  child: Text('投稿方式',
                      style: TextStyle(
                          fontFamily: AccountTheme.sans,
                          fontFamilyFallback: AccountTheme.sansFallback,
                          color: AccountTheme.text,
                          fontSize: 18,
                          fontWeight: FontWeight.w700))),
              for (final option in ['PROFILE', 'ROLE', 'CREATE_DRAMA'])
                ListTile(
                    minTileHeight: 52,
                    title: Text(submissionKinds[option]!),
                    trailing: Icon(
                        option == kind
                            ? Icons.check_circle
                            : Icons.radio_button_unchecked,
                        color: option == kind
                            ? AccountTheme.accent
                            : AccountTheme.muted),
                    onTap: () => Navigator.pop(sheetContext, option)),
            ])),
          )),
    );
    if (!mounted ||
        selected == null ||
        epoch != widget.session.epoch ||
        party != widget.session.partyId) return;
    await selectSubmissionKind(selected);
  }

  Future<void> chooseInvitationRule(String rule) async {
    setState(() {
      busy = true;
      error = null;
      invitation = null;
      invitationRule = rule;
    });
    try {
      final c = await api.invitationContext(widget.listingId!, rule);
      if (mounted) {
        setState(() => invitation = {
              'rule_id': rule,
              'submission': {...c, 'source_listing_id': c['listing_id']}
            });
      }
    } on AccountError catch (e) {
      if (mounted) setState(() => error = v5Error(e));
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  Future<void> selectSubmissionKind(String next) async {
    if (next == kind || selectionLocked || !(await confirmSelection())) return;
    final previousConsent =
        submissionFormKey.currentState?.values['consent_id'];
    setState(() {
      // All three kinds use the same COOPERATION_SUBMISSION authorization.
      // Keep the chosen avatar/recipient and only reset kind-specific inputs.
      retainedConsentId = previousConsent is String ? previousConsent : null;
      kind = next;
      submissionFormKey = GlobalKey<V5FormState>();
    });
  }

  Widget section(String title, List<Widget> content) => Padding(
      padding: const EdgeInsets.only(bottom: 18),
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Text(title,
            style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w700)),
        const SizedBox(height: 10),
        ...content,
      ]));

  @override
  Widget build(BuildContext context) {
    final d = detail;
    final invitation = kind == 'INVITATION';
    return V5Frame(
        plaza: true,
        api: api,
        title: invitation ? '发起邀约' : '投稿自荐',
        footer: !invitation &&
                (d == null ||
                    !permitted ||
                    avatarId == null ||
                    (delegated && notice == null) ||
                    consentChoices(d).isEmpty)
            ? tradeButton('提交审核', null)
            : null,
        children: [
          if (invitation) tradeHeading('发起邀约', fontSize: 28),
          V5RecoveryPanel(
              api: api,
              label: api.recoveryLabel,
              restore: api.restoreOperation,
              onRestored: (r) => Navigator.pushReplacementNamed(
                  context, '/notices/record?recordId=${r['id']}')),
          if (busy) const LinearProgressIndicator(),
          if (error != null) ...[
            appNotice(error!, icon: Icons.error_outline),
            tradeButton(
                '重新读取',
                selectionLocked
                    ? null
                    : (personId == null ? load : () => choose(personId!)),
                outline: true),
          ],
          if (invitation &&
              source == null &&
              widget.listingId == null &&
              !busy) ...[
            appNotice('暂不能从公开艺人主页发起新的邀约。你可以继续查看已有邀约的客服处理记录，或浏览公开通告。'),
            tradeButton(
                '查看已有客服处理记录',
                () =>
                    Navigator.pushNamed(context, '/notices/records?kind=CASE'),
                outline: true),
            tradeButton('浏览公开通告',
                () => Navigator.pushNamed(context, '/notices/catalog'),
                outline: true),
          ],
          if (invitation && widget.listingId != null) ...[
            if (rules.isEmpty && !busy) appNotice('当前没有已生效的邀约规则，请稍后再试。'),
            if (rules.isNotEmpty)
              DropdownButtonFormField<String>(
                  initialValue: invitationRule,
                  isExpanded: true,
                  decoration: const InputDecoration(labelText: '本次邀约适用规则'),
                  items: rules
                      .map((r) => DropdownMenuItem(
                          value: r.id, child: Text(r.rule['version'])))
                      .toList(),
                  onChanged: busy || api.pending('/submissions') != null
                      ? null
                      : (v) => chooseInvitationRule(v!)),
            if (this.invitation != null) _invitationForm(this.invitation!),
          ],
          if (invitation && source != null) _invitationForm(source!.data),
          if (!invitation) ...[
            if (notice != null)
              tradeHeading(notice!.notice['title'],
                  eyebrow:
                      '${noticeTypes[notice!.notice['type']]} · ${v5LocalDate(notice!.notice['valid_until'])} 截止',
                  fontSize: 26),
            section('投稿方式', [
              Material(
                  color: AccountTheme.surface,
                  borderRadius: BorderRadius.circular(14),
                  child: ListTile(
                      minTileHeight: 52,
                      title: Text(submissionKinds[kind]!),
                      trailing: const Text('更改 ›'),
                      onTap: selectionLocked ? null : showKindPicker)),
            ]),
            section('投稿数字人', [
              Material(
                color: AccountTheme.surface,
                borderRadius: BorderRadius.circular(14),
                child: ListTile(
                  minTileHeight: 52,
                  title: Text(d == null
                      ? '选择本人或获托艺人'
                      : (d.avatars
                              .where((a) => a.id == avatarId)
                              .firstOrNull
                              ?.name ??
                          d.person.name)),
                  subtitle: d == null ? null : Text(d.person.name),
                  trailing: const Icon(Icons.chevron_right),
                  onTap: selectionLocked || people.isEmpty
                      ? null
                      : () async {
                          final epoch = widget.session.epoch,
                              party = widget.session.partyId;
                          final selected = await showModalBottomSheet<String>(
                            context: context,
                            backgroundColor: AccountTheme.surface,
                            builder: (c) => AccountTheme(
                                plaza: true,
                                child: SafeArea(
                                    child: ListView(
                                  shrinkWrap: true,
                                  children: [
                                    for (final p in people)
                                      ListTile(
                                          minTileHeight: 52,
                                          title: Text(p.name),
                                          selected: p.id == personId,
                                          onTap: () => Navigator.pop(c, p.id)),
                                  ],
                                ))),
                          );
                          if (mounted &&
                              selected != null &&
                              epoch == widget.session.epoch &&
                              party == widget.session.partyId)
                            await choose(selected);
                        },
                ),
              ),
              if (d != null && d.avatars.length > 1) ...[
                const SizedBox(height: 8),
                for (final a in d.avatars)
                  ListTile(
                      minTileHeight: 52,
                      title: Text(a.name),
                      trailing: Icon(a.id == avatarId
                          ? Icons.check_circle
                          : Icons.radio_button_unchecked),
                      onTap: selectionLocked ? null : () => chooseAvatar(a.id)),
              ],
              if (d != null && d.avatars.isEmpty) appNotice('暂无可投稿的数字人'),
            ]),
            if (d != null) ...[
              if (!permitted) appNotice('当前机构未取得本人的合作投稿委托。请先由本人明确授权。'),
              if (permitted && delegated && notice == null)
                appNotice('机构代艺人投稿，请先打开具体通告，再选择本次投稿的艺人。'),
              if (permitted &&
                  avatarId != null &&
                  (!delegated || notice != null)) ...[
                if (consentChoices(d).isEmpty) ...[
                  appNotice('本次数字人没有适用的已审合作投稿授权。'),
                  if (!delegated)
                    tradeButton(
                        '办理本人同意',
                        () => Navigator.pushNamed(
                            context, '/artists/person?personId=${d.person.id}'),
                        outline: true),
                ] else
                  _submissionForm(d, consentChoices(d)),
              ],
            ],
          ],
        ]);
  }

  Widget _invitationForm(Map<String, dynamic> original) {
    final s = v5Map(original['submission']);
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      tradeSection('确认本次邀约对象', [
        Row(children: [
          const Icon(Icons.person_outline,
              color: AccountTheme.accent, size: 32),
          const SizedBox(width: 12),
          Expanded(
              child: Text(s['display_name'] ?? '已选择公开艺人',
                  style: const TextStyle(
                      fontSize: 20, fontWeight: FontWeight.w700))),
        ]),
        const SizedBox(height: 12),
        ExpansionTile(
            tilePadding: EdgeInsets.zero,
            title: const Text('核对本次公开资料引用'),
            children: [
              tradeFact('具体真人', s['person_id']),
              tradeFact('具体数字人', s['avatar_id']),
              tradeFact('接收方原引用', s['target_party_id']),
            ]),
        appNotice('仅向当前获准公开的艺人发送本次合作意向；提交、审核与回应时重新核对有效范围，不直接取得出演权。')
      ]),
      V5Form(
          actionInFooter: true,
          canSubmit: !busy,
          api: api,
          title: '这次拍摄的目的与说明',
          action: '提交本次邀约审核',
          suffix: '/submissions',
          fields: const [
            V5Field('purpose', '拍摄目的与本次用途', hint: '最多200字'),
            V5Field('content', '意向内容说明', type: 'multiline', hint: '最多4000字')
          ],
          restore: (b) => v5Map(b['submission']),
          buildBody: (v) => {
                'rule_id': original['rule_id'],
                'submission': {
                  'kind': 'INVITATION',
                  if (s['source_listing_id'] != null)
                    'source_listing_id': s['source_listing_id'],
                  'target_party_id': s['target_party_id'],
                  'notice_id': null,
                  'person_id': s['person_id'],
                  'avatar_id': s['avatar_id'],
                  'consent_id': s['consent_id'],
                  'purpose': v['purpose'],
                  'content': v['content'],
                  'role': null,
                  'material_asset_ids':
                      v5InputIds(v['material_asset_ids'] ?? '')
                }
              },
          parse: api.validateRecord,
          beforeSubmit: (body) async {
            final submission = v5Map(body['submission']);
            if ('${submission['purpose']}'.trim().length > 200 ||
                '${submission['content']}'.trim().length > 4000 ||
                (submission['material_asset_ids'] as List).length > 6) {
              throw const AccountError(400, 'NOTICE_SUBMISSION_INVALID');
            }
          },
          extra: (v, set, enabled) => [
                tradeSection('本次参考材料（可选）', [
                  const Text('最多6份，只提交本次选取且有权使用的材料，不开放完整私有素材库。',
                      style: TextStyle(color: AccountTheme.muted, height: 1.6)),
                  const SizedBox(height: 12),
                  SupplyFiles(
                      api: SupplyApi(widget.session),
                      purpose: 'AVATAR_MATERIAL',
                      maxFiles: 6,
                      ids: v5InputIds(v['material_asset_ids'] ?? ''),
                      enabled: enabled,
                      onChanged: (ids) =>
                          set('material_asset_ids', ids.join(', '))),
                ]),
                tradeSection('提交后的联系与处理', [
                  const Text('对方可表示感兴趣或婉拒。双方确认且获准后，可在客服工单内沟通。',
                      style: TextStyle(fontSize: 15, height: 1.6)),
                  const Divider(height: 24),
                  const Text('提交意向不等于授权、签约或开放双向聊天。',
                      style: TextStyle(color: AccountTheme.muted, height: 1.6)),
                ]),
                appNotice('当前仅保护本页未提交内容，离开时会提示确认；尚无邀约草稿保存接口，不会把提交审核冒充保存个人草稿。'),
              ],
          onSuccess: (r) => Navigator.pushReplacementNamed(
              context, '/notices/record?recordId=${r['id']}'))
    ]);
  }

  Widget _submissionForm(ArtistDetail d, Map<String, String> options) {
    final automatic = notice != null && options.length == 1;
    final initialConsent = automatic
        ? options.keys.single
        : (options.containsKey(retainedConsentId) ? retainedConsentId : null);
    return V5Form(
        actionInFooter: true,
        canSubmit: !busy,
        key: submissionFormKey,
        api: api,
        title: '投稿资料',
        action: '提交审核',
        disableUntilRequired: true,
        suffix: '/submissions',
        restore: (b) => {
              ...v5Map(b['submission']),
              'rule_id': b['rule_id'],
              'material_asset_ids':
                  (b['submission']['material_asset_ids'] as List).join(', ')
            },
        initial: {
          if (notice != null) 'rule_id': notice!.raw['rule_id'],
          if (initialConsent != null) 'consent_id': initialConsent,
        },
        beforeField: (field, values, set, enabled) => [
              if (automatic &&
                  (pendingConsentMatches(values, initialConsent)) &&
                  field.keyName == 'purpose')
                ExpansionTile(
                  tilePadding: EdgeInsets.zero,
                  title: const Text('已授权 · 查看详情'),
                  subtitle: Text([
                    recipientNames[notice!.raw['owner_party_id']] ??
                        '《${notice!.notice['title']}》发布方',
                    if (delegated && delegatedRefs[initialConsent] != null)
                      '有效至 ${v5LocalDate(delegatedRefs[initialConsent]!['valid_until'])}',
                    if (!delegated)
                      for (final c
                          in consents.where((r) => r.id == initialConsent))
                        '有效至 ${v5LocalDate(c.data['valid_until'])}',
                  ].join('\n')),
                  children: [SelectableText(options[initialConsent]!)],
                ),
              if (field.keyName == 'purpose')
                const Padding(
                    padding: EdgeInsets.only(top: 8, bottom: 12),
                    child: Text('投稿资料',
                        style: TextStyle(
                            fontSize: 18, fontWeight: FontWeight.w700))),
            ],
        facts: [
          tradeFact('投稿数字人',
              d.avatars.where((a) => a.id == avatarId).firstOrNull?.name),
          if (automatic) tradeFact('本次授权', options[initialConsent]),
        ],
        fields: [
          if (notice == null)
            V5Field('rule_id', '本次已生效投稿规则',
                choices: {for (final r in rules) r.id: r.rule['version']}),
          if (!automatic)
            V5Field('consent_id', '选择本次接收方授权',
                wrapChoices: true, choices: options),
          const V5Field('purpose', '投稿用途', maxLength: 200),
          if (kind == 'ROLE') const V5Field('role', '想演角色', maxLength: 160),
          const V5Field('content', '投稿内容', type: 'multiline', maxLength: 4000),
        ],
        buildBody: (v) {
          if (widget.noticeId != null && notice == null ||
              !consentChoices(d).containsKey(v['consent_id'])) {
            throw const AccountError(400, 'NOTICE_SUBMISSION_CONSENT_REQUIRED');
          }
          final consent = delegated
              ? null
              : consents.where((c) => c.id == v['consent_id']).firstOrNull;
          if (!delegated && consent == null) {
            throw const AccountError(400, 'NOTICE_SUBMISSION_CONSENT_REQUIRED');
          }
          final target = notice?.raw['owner_party_id'] ??
              consent?.data['grantee_party_id'];
          api.key('$target');
          return {
            'rule_id': notice?.raw['rule_id'] ?? api.key('${v['rule_id']}'),
            'submission': {
              'kind': kind,
              'target_party_id': target,
              'notice_id': notice?.id,
              'person_id': d.person.id,
              'avatar_id': delegated
                  ? delegatedRefs[v['consent_id']]!['avatar_id']
                  : consent!.avatarId,
              'consent_id': api.key('${v['consent_id']}'),
              'purpose': v['purpose'],
              'content': v['content'],
              'role': kind == 'ROLE' ? v['role'] : null,
              'material_asset_ids': v5InputIds(v['material_asset_ids'] ?? '')
            }
          };
        },
        beforeSubmit: (body) async {
          final submission = v5Map(body['submission']);
          if ('${submission['purpose']}'.trim().length > 200 ||
              '${submission['content']}'.trim().length > 4000 ||
              (submission['material_asset_ids'] as List).length > 6) {
            throw const AccountError(400, 'NOTICE_SUBMISSION_INVALID');
          }
          final fresh = await artists.person(d.person.id);
          final actions = await artists.actions(fresh);
          if ((fresh.person.owner != api.owner()) != delegated ||
              !actions.contains('SUBMIT_COOPERATION') ||
              !fresh.avatars.any((a) => a.id == submission['avatar_id'])) {
            throw const AccountError(403, 'NOTICE_TARGET_MISMATCH');
          }
          final matching = delegated
              ? (await api.submissionOptions(d.person.id, notice!.id)).any(
                  (c) =>
                      validDelegated(c, fresh) &&
                      c['consent_id'] == submission['consent_id'] &&
                      c['avatar_id'] == submission['avatar_id'] &&
                      c['target_party_id'] == submission['target_party_id'])
              : (await artists.allRecords(d.person.id, 'CONSENT')).any((c) =>
                  validConsent(c, fresh) &&
                  c.id == submission['consent_id'] &&
                  c.avatarId == submission['avatar_id'] &&
                  c.data['grantee_party_id'] == submission['target_party_id']);
          if (!matching) {
            throw const AccountError(400, 'NOTICE_SUBMISSION_CONSENT_REQUIRED');
          }
        },
        parse: api.validateRecord,
        onSuccess: (r) => Navigator.pushReplacementNamed(
            context, '/notices/record?recordId=${r['id']}'),
        extra: (v, set, enabled) => [
              tradeSection('投稿材料（可选）', [
                const Text('仅递交本次明确选择的材料，不授予训练、商用或后续参演权。'),
                const SizedBox(height: 12),
                SupplyFiles(
                    api: SupplyApi(widget.session),
                    purpose: 'AVATAR_MATERIAL',
                    maxFiles: 6,
                    ids: v5InputIds(v['material_asset_ids'] ?? ''),
                    enabled: enabled,
                    onChanged: (ids) =>
                        set('material_asset_ids', ids.join(', ')))
              ]),
              tradeSection('单向投稿说明', [
                const Text('材料经独立审核后单向递交。接收方表示感兴趣后可查看客服工单，双方确认且获准后才能在工单内沟通。',
                    style: TextStyle(fontSize: 14, height: 1.6)),
                const Divider(height: 24),
                const Text('不会自动付款、签约、授权或授角。未提交的内容仅保留在本页，无法保存为草稿。',
                    style: TextStyle(color: AccountTheme.muted, height: 1.6)),
              ]),
            ]);
  }

  bool pendingConsentMatches(Map<String, dynamic> values, String? id) =>
      values['consent_id'] == id;
}
