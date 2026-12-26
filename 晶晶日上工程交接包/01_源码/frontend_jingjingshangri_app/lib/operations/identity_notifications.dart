import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../account/account_api.dart';
import '../account/account_session.dart';
import '../account/account_theme.dart';
import '../artists/artists_api.dart';
import '../engagement/community_support.dart';
import '../trade/trade_widgets.dart';
import '../production/production_api.dart';
import '../production/production_models.dart';
import '../production/production_widgets.dart' show productionVersionTitle;

import '../support/tickets.dart' show supportTicket;
import 'operation_api.dart';
import 'operation_models.dart';
import 'operation_widgets.dart';
import 'notification_identity_card.dart';

const notificationChannels = {
  'ORDER_CONVERSATIONS': '订单会话',
  'SUBMISSION_INTENTS': '投稿意向',
  'ACTIVITY_VOTING': '活动投票',
  'SYSTEM': '系统通知'
};
Map<String, dynamic> notificationSnapshot(Map<String, dynamic> d) {
  final counts = communityMap(d['channels']);
  communityRequire(communityId(d['snapshot_id']) &&
      d['coverage'] == 'CURRENT_AUTHORIZED_NOTIFICATIONS' &&
      d['total'] is int &&
      d['total'] >= 0 &&
      notificationChannels.keys
          .every((k) => counts[k] is int && counts[k] >= 0) &&
      counts.values.fold<int>(0, (a, b) => a + (b as int)) == d['total'] &&
      DateTime.tryParse('${d['expires_at']}') != null);
  return d;
}

Map<String, dynamic> notificationFeedItem(Map<String, dynamic> d) {
  final target = communityMap(d['target']);
  communityRequire(d['id'] is int &&
      d['id'] > 0 &&
      d['read'] is bool &&
      d['event_code'] is String &&
      notificationChannels.containsKey(d['channel']) &&
      communityId(d['record_id']) &&
      communityId(target['record_id']) &&
      [
        ...operationDomains.keys,
        'NOTICES',
        'PRIVACY',
        'SUPPORT',
        'ENGAGEMENT',
        'AUDITIONS',
        'GIG_ORDER',
        'AUDITION_MESSAGE',
        'GIG_MESSAGE'
      ].contains(target['domain']));
  return d;
}

String? notificationTargetRoute(Map<String, dynamic> target) {
  final id = communityRequiredId('${target['record_id']}', '通知业务');
  return switch (target['domain']) {
    'SUPPORT' => '/support/ticket?ticketId=$id',
    'AUDITIONS' => '/auditions/messages?bookingId=$id',
    'GIG_ORDER' => '/gigs/conversation?orderId=$id',
    'ENGAGEMENT' => '/engagement/record?recordId=$id',
    'NOTICES' => '/notices/record?recordId=$id',
    'PRIVACY' => '/privacy/requests?view=request&recordId=$id',
    _ => null,
  };
}

String? productionNotificationAction(ProductionRecord version,
    ProductionRecord project, {required String party, required bool owner}) {
  if (!owner || !project.buyer(party) || version.kind != 'VERSION' ||
      version.projectId != project.id || version.status != 'APPROVED' ||
      !version.current(project) || version.accepted(project) ||
      !['READY', 'IN_PROGRESS'].contains(project.status)) {
    return null;
  }
  return '审阅当前${productionStages[version.stage]}版本';
}

class IdentityNotificationsPage extends StatelessWidget {
  const IdentityNotificationsPage({super.key, this.embedded = false});
  final bool embedded;
  @override
  Widget build(BuildContext context) {
    final s = context.watch<AccountSession>();
    if (embedded &&
        (!s.isLoggedIn ||
            s.partyId == null ||
            s.operationsAccessDenied ||
            s.selected?['membership']?['current_status'] != 'ACTIVE' ||
            ['CLOSED', 'SUSPENDED'].contains(s.party?['current_status']))) {
      return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        tradeHeading('消息', eyebrow: '当前办事身份的通知'),
        const Text('请先登录并核对当前有效的办事身份，再查看本人获准的通知。'),
        tradeButton('核对账号与身份', () => Navigator.pushNamed(context, '/account')),
      ]);
    }
    return OperationsGate(
        returnRoute: '/operations/notifications',
        builder: (s) => _Notifications(session: s, embedded: embedded));
  }
}

class _Notifications extends StatefulWidget {
  const _Notifications({required this.session, required this.embedded});
  final AccountSession session;
  final bool embedded;
  @override
  State<_Notifications> createState() => _NotificationsState();
}

class _NotificationsState extends State<_Notifications> {
  late final api = OperationApi(widget.session);
  Map<String, dynamic>? snapshot;
  List<Map<String, dynamic>> rows = [];
  String? channel, error, countError;
  int? cursor;
  bool busy = false, unread = false;
  int ticket = 0;
  final verifiedActions = <int, ({String title, String next})>{};
  bool readingActions = false;
  bool actionsOnly = false;
  final seen = <int>{};
  List<Map<String, dynamic>> get pending => widget.session.operationsPending
      .where((op) => (op['path'] as String).contains('/notifications/'))
      .toList();
  bool get locked => busy || pending.isNotEmpty;
  bool? visible;
  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final next = TickerMode.valuesOf(context).enabled &&
        (ModalRoute.of(context)?.isCurrent ?? true);
    if (next == visible) return;
    visible = next;
    if (!next) {
      ticket++;
      rows = [];
      cursor = null;
      snapshot = null;
      verifiedActions.clear();
      readingActions = false;
    } else {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted && visible == true) load();
      });
    }
  }

  @override
  void dispose() {
    ticket++;
    super.dispose();
  }

  Future<Map<String, dynamic>> read(String suffix,
      {Map<String, dynamic>? query}) async {
    final p = api.party(), epoch = widget.session.epoch;
    final d = await widget.session.read(
        '/api/v1/operations/notifications/$suffix',
        actingParty: p,
        query: query);
    api.check(epoch, p);
    return d;
  }

  Future<void> load({bool more = false}) async {
    if (more && (busy || cursor == null)) return;
    final t = ++ticket, previous = more ? cursor : null;
    setState(() {
      busy = true;
      error = null;
      if (!more) {
        rows = [];
        cursor = null;
        snapshot = null;
        countError = null;
        verifiedActions.clear();
        readingActions = false;
        seen.clear();
      }
    });
    if (!more) {
      try {
        final d = notificationSnapshot(await read('unread'));
        if (mounted && t == ticket) setState(() => snapshot = d);
      } catch (e) {
        if (mounted && t == ticket) {
          setState(() => countError = '未读数量读取失败，请重试。${communityError(e)}');
        }
      }
    }
    if (!mounted || t != ticket) return;
    try {
      final d = await read('feed', query: {
        'limit': 20,
        'unread_only': unread.toString(),
        if (channel != null) 'channel': channel,
        if (previous != null) 'cursor': previous
      });
      if (!mounted || t != ticket) return;
      final items = communityItems(d).map(notificationFeedItem).toList();
      communityRequire(d['next_cursor'] == null ||
          d['next_cursor'] is int &&
              (previous == null || d['next_cursor'] < previous) &&
              seen.add(d['next_cursor']));
      if (mounted && t == ticket) {
        setState(() {
          rows = [...rows, ...items];
          cursor = d['next_cursor'];
        });
        if (actionsOnly) await loadActions(t);
      }
    } catch (e) {
      if (mounted && t == ticket) setState(() => error = communityError(e));
    } finally {
      if (mounted && t == ticket) setState(() => busy = false);
    }
  }

  Future<void> write(String path, Map<String, dynamic> body,
      {bool recovery = false}) async {
    if (busy || !recovery && pending.isNotEmpty) return;
    setState(() {
      busy = true;
      error = null;
    });
    try {
      final p = api.party(), epoch = widget.session.epoch;
      await widget.session.write('POST', path, actingParty: p, body: body,
          validate: (d) {
        api.check(epoch, p);
        if (path.endsWith('/read-all')) {
          communityRequire(d['snapshot_id'] == body['snapshot_id'] &&
              d['marked_count'] is int &&
              d['marked_count'] >= 0 &&
              d['skipped_count'] is int &&
              d['skipped_count'] >= 0);
        } else {
          communityRequire(
              d['read'] == true && d['id'] == int.tryParse(path.split('/')[5]));
        }
      });
      if (mounted && visible == true) await load();
    } catch (e) {
      if (mounted) {
        setState(() {
          error = e is AccountError && e.code == 'NOTIFICATION_SNAPSHOT_EXPIRED'
              ? '这次未读快照已过期。请刷新通知后，再决定是否全部已读。'
              : communityError(e);
          if (e is AccountError && e.status == 409) snapshot = null;
        });
      }
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  Future<void> loadActions(int request) async {
    final session = widget.session;
    final epoch = session.epoch;
    final party = session.partyId;
    if (party == null || readingActions) return;
    setState(() { verifiedActions.clear(); readingActions = true; });
    bool current() => mounted && visible != false && ticket == request &&
        session.epoch == epoch && session.partyId == party;
    final targets = <String>{};
    try {
      for (final row in List.of(rows)) {
        if (!current()) return;
        final target = communityMap(row['target']);
        final id = target['record_id'] as String, domain = target['domain'];
        if (!targets.add('$domain/$id')) continue;
        ({String title, String next})? action;
        try {
          if (domain == 'SUPPORT') {
            final item = supportTicket(await session.read('/api/v1/support/tickets/$id', actingParty: party), session);
            if (item['id'] == id && item['current_status'] == 'NEEDS_INFO') {
              action = (title: item['title'] as String, next: '按客服要求补充说明或附件');
            }
          } else if (domain == 'PRODUCTION' && session.isOwner &&
              ['VERSION_CREATED', 'INDEPENDENT_REVIEW'].contains(row['event_code'])) {
            final production = ProductionApi(session);
            final version = await production.record(id);
            if (version.kind == 'VERSION' && version.projectId != null) {
              final project = await production.record(version.projectId!, kind: 'PROJECT');
              final next = productionNotificationAction(version, project, party: party, owner: session.isOwner);
              if (next != null) action = (title: productionVersionTitle(version), next: next);
            }
          }
        } on AccountError {
          // An inaccessible or superseded target cannot become an action.
        }
        if (current() && action != null) setState(() => verifiedActions[row['id']] = action!);
      }
    } finally {
      if (mounted && ticket == request) setState(() => readingActions = false);
    }
  }

  Future<String> _artistUpdateRoute(String avatarId) async {
    final artists = ArtistsApi(widget.session);
    String? cursor;
    final seen = <String>{};
    do {
      final people = await artists.people(cursor: cursor);
      for (final person in people.items) {
        final detail = await artists.person(person.id);
        if (detail.avatars.any((avatar) => avatar.id == avatarId)) {
          return '/artists/avatar?personId=${person.id}&avatarId=$avatarId';
        }
      }
      cursor = people.cursor;
      if (cursor != null && !seen.add(cursor)) break;
    } while (cursor != null);
    throw const AccountError(404, 'ARTIST_AVATAR_NOT_FOUND');
  }

  Future<void> open(Map<String, dynamic> n) async {
    setState(() => busy = true);
    try {
      final target = communityMap(n['target']);
      final eventCode = n['event_code'] as String;
      final artistUpdate = target['domain'] == 'SUPPLY' &&
          (eventCode.startsWith('ARTIST_CARD_') || eventCode.startsWith('ARTIST_PORTRAITS_'));
      final route = artistUpdate
          ? await _artistUpdateRoute(target['record_id'])
          : notificationTargetRoute(target) ??
              (await api.source(target['domain'], target['record_id'])).route;
      if (!mounted) return;
      await Navigator.pushNamed(context, route);
      if (mounted && visible == true) await load();
    } catch (e) {
      if (mounted) setState(() => error = communityError(e));
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final content = <Widget>[
      if (widget.embedded)
        Padding(
            padding: const EdgeInsets.only(top: 8, bottom: 10),
            child: LayoutBuilder(builder: (context, bounds) {
              const title = Text('消息', style: TextStyle(
                  fontSize: 26, fontWeight: FontWeight.w700));
              final readAll = TextButton(
                  onPressed: locked || snapshot == null ? null
                      : () => write('/api/v1/operations/notifications/read-all', {
                            'snapshot_id': snapshot!['snapshot_id'],
                            'channel': channel
                          }),
                  child: Text(channel == null ? '全部标为已读' : '本频道已读'));
              if (bounds.maxWidth < 340 && MediaQuery.textScalerOf(context).scale(14) > 20) {
                return Column(crossAxisAlignment: CrossAxisAlignment.start,
                    children: [title, Align(alignment: Alignment.centerRight, child: readAll)]);
              }
              return Row(children: [const Expanded(child: title), readAll]);
            }))
      else
        tradeHeading('消息', eyebrow: '按当前账号与办事身份查看'),
      NotificationIdentityCard(
          identity: widget.session.party?['display_name'] as String? ?? '待核对身份',
          showUnread: true, unread: snapshot?['total'] as int?, compact: true),
      // Keep every backend channel, including activity voting; counts are
      // authorized unread notification counts, not invented conversation totals.
      Container(
        decoration: BoxDecoration(color: AccountTheme.surface,
            borderRadius: BorderRadius.circular(12)),
        child: SingleChildScrollView(
          scrollDirection: Axis.horizontal,
          child: Row(children: [
            for (final c in <MapEntry<String?, String>>[
              const MapEntry(null, '全部'), ...notificationChannels.entries
            ])
              TextButton(
                key: ValueKey('notification-channel:${c.key ?? 'ALL'}'),
                onPressed: locked ? null : () {
                  channel = c.key;
                  load();
                },
                style: TextButton.styleFrom(
                    minimumSize: const Size(44, 44),
                    padding: const EdgeInsets.symmetric(horizontal: 8),
                    foregroundColor: channel == c.key
                        ? AccountTheme.accent : AccountTheme.muted),
                child: Text('${c.value}${snapshot == null ? '' : ' · ${c.key == null ? snapshot!['total'] : communityMap(snapshot!['channels'])[c.key]}'}',
                    style: const TextStyle(fontSize: 12)),
              ),
          ]),
        ),
      ),
      const SizedBox(height: 6),
      Wrap(spacing: 8, runSpacing: 4, children: [
        ChoiceChip(label: const Text('记录'), selected: !actionsOnly && !unread,
          onSelected: locked ? null : (_) {
            final wasUnread = unread;
            setState(() { actionsOnly = false; unread = false; });
            if (wasUnread) load();
          }),
        ChoiceChip(label: const Text('未读'), selected: !actionsOnly && unread,
          onSelected: locked ? null : (_) {
            final changed = !unread || actionsOnly;
            setState(() { actionsOnly = false; unread = true; });
            if (changed) load();
          }),
        ChoiceChip(label: const Text('待办'), selected: actionsOnly,
          onSelected: locked || readingActions ? null : (_) {
            setState(() { actionsOnly = true; });
            if (unread) {
              unread = false;
              load();
            } else {
              loadActions(ticket);
            }
          }),
      ]),
      if (countError != null)
        Text(countError!, style: const TextStyle(color: AccountTheme.danger)),
      if (!widget.embedded) tradeButton(
          channel == null ? '全部标为已读' : '本频道全部已读',
          locked || snapshot == null
              ? null
              : () => write('/api/v1/operations/notifications/read-all', {
                    'snapshot_id': snapshot!['snapshot_id'],
                    'channel': channel
                  }),
          outline: true),
      const Padding(padding: EdgeInsets.symmetric(vertical: 6),
          child: Text('新到消息保留未读。通知已读不等于原会话已读或业务已办理。',
            style: TextStyle(fontSize: 12, color: AccountTheme.muted, height: 1.5))),
      if (busy) const LinearProgressIndicator(),
      if (error != null)
        Text(error!, style: const TextStyle(color: AccountTheme.danger)),
      for (final op in pending)
        tradeSection('上次已读操作待核对', [
          const Text('恢复原请求不会扩大到新到消息。'),
          tradeButton(
              '恢复原已读操作',
              busy
                  ? null
                  : () => write(op['path'], communityMap(op['body']),
                      recovery: true)),
        ]),
      if (actionsOnly && readingActions) const LinearProgressIndicator(),
      if (actionsOnly && !readingActions && !busy && verifiedActions.isEmpty)
        const Text('当前已读入的通知中，尚未核对到可办的制作审阅或客服补件。'),
      for (final n in rows.where((n) => !actionsOnly || verifiedActions.containsKey(n['id'])))
        Container(
          margin: const EdgeInsets.only(bottom: 8),
          padding: const EdgeInsets.fromLTRB(14, 12, 12, 6),
          decoration: BoxDecoration(
            color: verifiedActions.containsKey(n['id'])
                ? const Color(0xFF30271C) : AccountTheme.surface,
            borderRadius: BorderRadius.circular(15),
            border: Border.all(color: verifiedActions.containsKey(n['id'])
                ? const Color(0xFF6A512B) : AccountTheme.border)),
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Expanded(child: Text(
                verifiedActions[n['id']]?.title ?? operationEvent(n['event_code']),
                style: const TextStyle(fontSize: 15, height: 1.4,
                    fontWeight: FontWeight.w700))),
              const SizedBox(width: 8),
              Semantics(label: n['read'] ? '已读' : '未读',
                child: Icon(n['read'] ? Icons.done : Icons.circle,
                  size: n['read'] ? 16 : 8,
                  color: n['read'] ? AccountTheme.muted : AccountTheme.accent)),
            ]),
            const SizedBox(height: 4),
            if (verifiedActions[n['id']] case final action?)
              Text(action.next, style: const TextStyle(fontSize: 13, color: AccountTheme.accent)),
            Wrap(spacing: 8, runSpacing: 3, children: [
              Text(notificationChannels[n['channel']]!,
                style: const TextStyle(fontSize: 12, color: AccountTheme.muted)),
              Text(communityDate(n['created_at']),
                style: const TextStyle(fontSize: 12, color: AccountTheme.muted)),
            ]),
            Wrap(spacing: 8, children: [
              TextButton(onPressed: locked ? null : () => open(n),
                style: TextButton.styleFrom(
                  padding: const EdgeInsets.symmetric(horizontal: 4),
                  foregroundColor: AccountTheme.accent),
                child: const Text('查看对应业务')),
              if (n['read'] == false)
                TextButton(onPressed: locked ? null
                    : () => write('/api/v1/operations/notifications/${n['id']}/read', {}),
                  style: TextButton.styleFrom(foregroundColor: AccountTheme.muted),
                  child: const Text('标记已读')),
            ]),
          ]),
        ),
      if (!busy && error == null && rows.isEmpty)
        Text(cursor == null ? '当前没有获准查看的通知。' : '本页暂没有可显示的通知，可继续读取。'),
      if (cursor != null)
        tradeButton('继续读取通知', locked ? null : () => load(more: true),
            outline: true),
      tradeButton('刷新消息与未读', locked ? null : load, outline: true),
      if (widget.embedded) ...[
        const SizedBox(height: 12),
        tradeButton('联系平台客服',
            locked ? null : () => Navigator.pushNamed(context, '/help'),
            outline: true),
        const Text('投稿意向与原订单会话在对应业务中查看。',
            style: TextStyle(fontSize: 12, color: AccountTheme.muted, height: 1.5)),
      ],
    ];
    return widget.embedded
        ? Column(
            crossAxisAlignment: CrossAxisAlignment.stretch, children: content)
        : tradeScaffold(context, '消息', content, locked: locked);
  }
}

class NotificationActivityPage extends StatelessWidget {
  const NotificationActivityPage({super.key, required this.recordId});
  final String recordId;
  @override
  Widget build(BuildContext context) => CommunityGate(
      domain: 'engagement',
      route: '/engagement/record?recordId=$recordId',
      title: '活动记录',
      builder: (s) => _ActivityRecord(session: s, id: recordId));
}

class _ActivityRecord extends StatefulWidget {
  const _ActivityRecord({required this.session, required this.id});
  final AccountSession session;
  final String id;
  @override
  State<_ActivityRecord> createState() => _ActivityRecordState();
}

class _ActivityRecordState extends State<_ActivityRecord> {
  Map<String, dynamic>? record;
  String? error;
  bool busy = false;
  @override
  void initState() {
    super.initState();
    load();
  }

  Future<void> load() async {
    setState(() {
      busy = true;
      record = null;
      error = null;
    });
    try {
      final d = await CommunityApi(widget.session, 'engagement')
          .read('records/${communityRequiredId(widget.id, '活动记录')}');
      communityRecord(d, id: widget.id);
      if (mounted) setState(() => record = d);
    } catch (e) {
      if (mounted) setState(() => error = communityError(e));
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final r = record, d = communityMaybeMap(record?['data']);
    final eventId =
        r != null && r['kind'] == 'COMPETITION' ? r['id'] : d['event_id'];
    return tradeScaffold(context, '活动记录', [
      if (busy) const LinearProgressIndicator(),
      if (error != null) Text(error!),
      if (r != null) ...[
        tradeHeading('${d['title'] ?? const {
              'VOTE': '我的投票',
              'APPEAL': '我的活动异议',
              'REWARD': '我的活动奖励',
              'CANDIDATE': '参选记录',
              'COMPETITION': '活动进度'
            }[r['kind']] ?? '活动业务记录'}'),
        tradeSection('本条记录状态', [
          Text(communityState(r['current_status']), style: const TextStyle(
              fontSize: 20, color: AccountTheme.accent, fontWeight: FontWeight.w700)),
          const SizedBox(height: 10),
          const Text('请进入对应活动查看完整规则和处理结果；收到通知不代表奖励已经兑现。',
              style: TextStyle(color: AccountTheme.muted, height: 1.6)),
        ]),
        if (d['reason'] is String) Text(d['reason']),
        if (d['body'] is String) Text(d['body']),
        if (communityId(eventId))
          tradeButton(
              '查看对应活动',
              () => Navigator.pushNamed(
                  context, '/engagement?view=competition&recordId=$eventId')),
        if (r['kind'] == 'REWARD')
          tradeButton('查看我的奖励与兑现',
              () => Navigator.pushNamed(context, '/engagement?view=exposures'),
              outline: true),
        communityRecordId(r),
      ],
      tradeButton('重新读取记录', busy ? null : load, outline: true),
    ]);
  }
}
