import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:provider/provider.dart';
import 'package:jingjingshangri_app/account/account_session.dart';
import '../navigation/v52_current_shell_visual_test.dart'
    show capture, loadVisualFonts, saveCurrent;
import 'package:jingjingshangri_app/notices/notices_pages.dart';
import '../account/fake_account_api.dart';
import '../artists/artists_fixtures.dart';
import '../trade/trade_api_test.dart' show buyerSession;
import '../stock/v5_test_host.dart';
import 'notices_test.dart' show noticeId, noticeData;

const secondConsent = 'a3333333-3333-4333-8333-333333333334';
const unknownAvatar = 'a2222222-2222-4222-8222-222222222229';

Map<String, dynamic> cooperation({
  String id = recordKey,
  String avatar = avatarKey,
  String grantee = orgId,
  String status = 'APPROVED',
  String expires = '2099-01-01T00:00:00Z',
}) {
  final r = artistRecord(status: status);
  return {
    ...r,
    'id': id,
    'avatar_id': avatar,
    'data': {
      ...r['data'],
      'purposes': ['COOPERATION_SUBMISSION'],
      'grantee_party_id': grantee,
      'valid_until': expires,
      'terms': '本次合作授权',
    }
  };
}

FakeAccountAdapter adapter(List<Map<String, dynamic>> records,
    {bool failFirstConsent = false, bool revokeOnSubmit = false}) {
  var reads = 0;
  return FakeAccountAdapter(handler: (r) {
    if (r.path.endsWith('/notices/catalog/$noticeId')) {
      return envelope({
        'id': noticeId,
        'object_version': 1,
        'rule_id': noticeId,
        'official': false,
        'chat_enabled': false,
        'owner_party_id': orgId,
        'notice': noticeData('DRAMA'),
      });
    }
    if (r.path.endsWith('/notices/rules')) {
      return envelope({
        'items': [
          {
            'id': noticeId,
            'content_sha256': 'a' * 64,
            'rule': {
              'version': '已生效规则',
              'terms': '测试规则',
              'submission_days': 30,
              'minimum_levels': {
                'EVENT': 3,
                'COMMERCIAL': 1,
                'RECRUITMENT': 1,
                'OFFICIAL': null
              }
            },
          }
        ],
        'next_cursor': null
      });
    }
    if (r.path.endsWith('/artists/people')) {
      return envelope({
        'items': [personData()],
        'next_cursor': null
      });
    }
    if (r.path.endsWith('/artists/people/$personKey')) {
      return envelope(detailData());
    }
    if (r.path.endsWith('/artists/people/$personKey/records')) {
      reads++;
      if (failFirstConsent && reads == 1) {
        return envelope({'code': 'SERVICE_UNAVAILABLE'},
            status: 503, error: true);
      }
      return envelope({
        'items': revokeOnSubmit && reads > 1 ? [] : records,
        'next_cursor': null
      });
    }
    if (r.path.endsWith('/submissions') && r.method == 'POST') {
      return envelope({'code': 'SERVICE_UNAVAILABLE'},
          status: 503, error: true);
    }
    return FakeAccountAdapter().defaultReply(r);
  });
}

Future<void> choosePerson(WidgetTester t) async {
  final entry = find.text('选择本人或获托艺人');
  await reveal(t, entry);
  await t.tap(entry);
  await frames(t);
  await t.tap(find.text('本人测试艺人').last);
  await frames(t);
}

Future<void> enterRole(WidgetTester t) async {
  for (final pair in [
    ['投稿用途', '短片合作'],
    ['投稿内容', '希望参与当前项目'],
    ['想演角色', '女二号'],
  ]) {
    final field = find.widgetWithText(TextFormField, pair[0]);
    await reveal(t, field);
    await t.enterText(field, pair[1]);
    await frames(t);
  }
}

void main() {
  for (final variant in [
    (width: 390.0, scale: 1.0),
    (width: 320.0, scale: 2.0)
  ]) {
    testWidgets('Flow3 实际投稿双尺寸 ${variant.width.toInt()} / ${variant.scale} 倍字号',
        (t) async {
      final a = adapter([cooperation()]);
      final s = (await t.runAsync(() => buyerSession(a)))!;
      final size = Size(variant.width, 838);
      t.view.physicalSize = size;
      t.view.devicePixelRatio = 1;
      addTearDown(t.view.reset);
      if (capture) await t.runAsync(loadVisualFonts);
      final boundary = GlobalKey();
      await t.pumpWidget(ChangeNotifierProvider<AccountSession>.value(
          value: s,
          child: MaterialApp(
              builder: (context, child) => RepaintBoundary(
                  key: boundary,
                  child: MediaQuery(
                      data: MediaQuery.of(context).copyWith(
                          textScaler: TextScaler.linear(variant.scale)),
                      child: child!)),
              home: const NoticesPage(
                  mode: 'submit', kind: 'ROLE', id: noticeId))));
      await frames(t);
      await saveCurrent(
          t, boundary, 'flow3_entry_${variant.width.toInt()}', size);
      await reveal(t, find.text('更改 ›'));
      await t.tap(find.text('更改 ›'));
      await frames(t);
      await saveCurrent(
          t, boundary, 'flow3_kind_${variant.width.toInt()}', size);
      await t.tap(find.text('投递想演角色').last);
      await frames(t);
      await choosePerson(t);
      t
          .state<ScrollableState>(find.byType(Scrollable).first)
          .position
          .jumpTo(0);
      await frames(t);
      await saveCurrent(
          t, boundary, 'flow3_selected_${variant.width.toInt()}', size);
      await reveal(t, find.text('已授权 · 查看详情'));
      await saveCurrent(
          t, boundary, 'flow3_authorized_${variant.width.toInt()}', size);
      expect(t.takeException(), isNull);
      expect(
          a.requests.where(
              (r) => r.method == 'POST' && r.path.endsWith('/submissions')),
          isEmpty);
    });
  }

  testWidgets('明确通告及唯一有效授权不要求重复选择，提交保持原引用', (t) async {
    final a = adapter([cooperation()]);
    final s = (await t.runAsync(() => buyerSession(a)))!;
    await host(
        t, s, const NoticesPage(mode: 'submit', kind: 'ROLE', id: noticeId));
    expect(find.text('投递想演角色'), findsOneWidget);
    expect(find.text('投递形象与模卡'), findsNothing);
    await choosePerson(t);
    expect(find.text('本人的测试数字人'), findsOneWidget);
    expect(find.text('已授权 · 查看详情'), findsOneWidget);
    expect(find.text('选择本次接收方授权'), findsNothing);
    await reveal(t, find.text('提交审核'));
    await t.tap(find.text('提交审核'));
    await frames(t);
    expect(
        a.requests.where(
            (r) => r.method == 'POST' && r.path.endsWith('/submissions')),
        isEmpty);
    await enterRole(t);
    await reveal(t, find.text('提交审核'));
    await t.tap(find.text('提交审核'));
    await frames(t);
    await t.tap(find.text('确认办理'));
    await frames(t);
    final posts = a.requests
        .where((r) => r.method == 'POST' && r.path.endsWith('/submissions'))
        .toList();
    expect(posts, hasLength(1));
    final body = posts.single.data['submission'];
    expect(body['avatar_id'], avatarKey);
    expect(body['person_id'], personKey);
    expect(body['consent_id'], recordKey);
    expect(body['target_party_id'], orgId);
    expect(body['notice_id'], noticeId);
    expect(body['role'], '女二号');
    expect(t.takeException(), isNull);
  });

  testWidgets('多份有效授权不自动选择，错对象、错接收方、过期或未审核均不用', (t) async {
    final a = adapter([
      cooperation(),
      cooperation(id: secondConsent, expires: '2098-01-01T00:00:00Z'),
      cooperation(
          id: 'a3333333-3333-4333-8333-333333333335', avatar: unknownAvatar),
      cooperation(
          id: 'a3333333-3333-4333-8333-333333333336', grantee: personId),
      cooperation(
          id: 'a3333333-3333-4333-8333-333333333337',
          expires: '2020-01-01T00:00:00Z'),
      cooperation(
          id: 'a3333333-3333-4333-8333-333333333338', status: 'SUBMITTED'),
    ]);
    final s = (await t.runAsync(() => buyerSession(a)))!;
    await host(
        t, s, const NoticesPage(mode: 'submit', kind: 'ROLE', id: noticeId));
    await choosePerson(t);
    final field =
        find.widgetWithText(DropdownButtonFormField<String>, '选择本次接收方授权');
    await reveal(t, field);
    // The dropdown must expose exactly the two eligible consents.
    await t.tap(field);
    await frames(t);
    final entries = find.byType(DropdownMenuItem<String>);
    expect(entries, findsWidgets);
    expect(find.textContaining('2098-01-01'), findsWidgets);
    expect(
        find.textContaining('2020-01-01 00:00:00 至 2020-01-01'), findsNothing);
    await t.tap(find.textContaining('2098-01-01').last);
    await frames(t);
    await enterRole(t);
    await reveal(t, find.text('提交审核'));
    await t.tap(find.text('提交审核'));
    await frames(t);
    await t.tap(find.text('确认办理'));
    await frames(t);
    final posts = a.requests
        .where((r) => r.method == 'POST' && r.path.endsWith('/submissions'))
        .toList();
    expect(posts, hasLength(1));
    expect(posts.single.data['submission']['consent_id'], secondConsent);
    expect(t.takeException(), isNull);
  });

  testWidgets('未指定通告时即使唯一授权也必须明确选择接收方', (t) async {
    final a = adapter([cooperation()]);
    final s = (await t.runAsync(() => buyerSession(a)))!;
    await host(t, s, const NoticesPage(mode: 'submit', kind: 'ROLE'));
    await choosePerson(t);
    expect(find.text('已授权 · 查看详情'), findsNothing);
    expect(find.text('选择本次接收方授权'), findsOneWidget);
  });

  testWidgets('授权读取失败可重试，不能冒充没有授权', (t) async {
    final a = adapter([cooperation()], failFirstConsent: true);
    final s = (await t.runAsync(() => buyerSession(a)))!;
    await host(
        t, s, const NoticesPage(mode: 'submit', kind: 'ROLE', id: noticeId));
    await choosePerson(t);
    expect(find.text('重新读取'), findsOneWidget);
    expect(find.text('办理本人同意'), findsNothing);
    await reveal(t, find.text('重新读取'));
    await t.tap(find.text('重新读取'));
    await frames(t);
    expect(find.text('已授权 · 查看详情'), findsOneWidget);
  });

  testWidgets('改填前取消保留原输入，确认更改保留可用数字人与授权', (t) async {
    final a = adapter([cooperation()]);
    final s = (await t.runAsync(() => buyerSession(a)))!;
    await host(
        t, s, const NoticesPage(mode: 'submit', kind: 'ROLE', id: noticeId));
    await choosePerson(t);
    await enterRole(t);
    Future<void> open() async {
      await reveal(t, find.text('更改 ›'));
      await t.tap(find.text('更改 ›'));
      await frames(t);
      await t.tap(find.text('投递形象与模卡'));
      await frames(t);
    }

    await open();
    await t.tap(find.text('继续填写'));
    await frames(t);
    expect(find.text('女二号'), findsOneWidget);
    await open();
    await t.tap(find.text('放弃填写并更换'));
    await frames(t);
    expect(find.text('投递形象与模卡'), findsOneWidget);
    expect(find.text('本人的测试数字人'), findsOneWidget);
    expect(find.text('已授权 · 查看详情'), findsOneWidget);
    expect(find.text('女二号'), findsNothing);
    expect(find.text('想演角色'), findsNothing);
    expect(t.takeException(), isNull);
  });

  testWidgets('提交前授权已失效时不发出新投稿', (t) async {
    final a = adapter([cooperation()], revokeOnSubmit: true);
    final s = (await t.runAsync(() => buyerSession(a)))!;
    await host(
        t, s, const NoticesPage(mode: 'submit', kind: 'ROLE', id: noticeId));
    await choosePerson(t);
    await enterRole(t);
    await reveal(t, find.text('提交审核'));
    await t.tap(find.text('提交审核'));
    await frames(t);
    await t.tap(find.text('确认办理'));
    await frames(t);
    expect(
        a.requests.where(
            (r) => r.method == 'POST' && r.path.endsWith('/submissions')),
        isEmpty);
    expect(t.takeException(), isNull);
  });
}
