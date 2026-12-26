// Actual application routes, isolated API fixtures; never a live money or
// personal-data request. Opt-in PNGs complement the existing behaviour tests.
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:jingjingshangri_app/trade/trade_widgets.dart'
    show tradeReference;
import 'package:flutter_test/flutter_test.dart';
import 'package:provider/provider.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:jingjingshangri_app/app.dart';
import 'package:jingjingshangri_app/services/user_provider.dart';
import '../account/fake_account_api.dart';
import '../contracts/contract_fixtures.dart' show contractSession;
import '../artists/artists_fixtures.dart' as artists;
import '../gigs/gig_fixtures.dart' as gigs;
import '../trade/trade_fixtures.dart' as trade;
import '../engagement/contract_six_test.dart' show link;
import '../licensing/license_fixtures.dart';
import '../privacy/account_execution_policy_test.dart' as privacy;
import '../production/production_fixtures.dart';
import '../support/invoices_test.dart' show invoiceFixture;
import '../trade/cashier_widgets_test.dart'
    show approvedOrder, cashierRoute, readCashier, cashierAction;
import '../trade/trade_api_test.dart' show buyerSession;
import '../wallet/wallet_fixtures.dart';
import '../stock/v5_test_host.dart' show reveal;
import 'app_navigation_test.dart' show frames;
import 'v52_current_shell_visual_test.dart'
    show capture, loadVisualFonts, saveCurrent;

FakeAccountAdapter _wallet() => FakeAccountAdapter(handler: (r) {
      if (r.path == '/api/v1/wallet/summary') return envelope(walletSummary());
      if (r.path == '/api/v1/wallet/rules') {
        return envelope({
          'items': [walletRule()]
        });
      }
      return FakeAccountAdapter().defaultReply(r);
    });
FakeAccountAdapter _guardian() => FakeAccountAdapter(handler: (r) {
      if (r.path == '/api/v1/guardians/records/$invitationId') {
        return envelope(link());
      }
      return FakeAccountAdapter().defaultReply(r);
    });
FakeAccountAdapter _license() => FakeAccountAdapter(handler: (r) {
      if (r.path.endsWith('/records')) {
        return envelope({
          'items': [licenseData('PRODUCT')],
          'next_cursor': null
        });
      }
      if (r.path.endsWith(productId)) return envelope(licenseData('PRODUCT'));
      return FakeAccountAdapter().defaultReply(r);
    });
FakeAccountAdapter _invoice() => FakeAccountAdapter(handler: (r) {
      if (r.path == '/api/v1/invoices/requests/$invitationId') {
        return envelope(invoiceFixture(state: 'NEEDS_INFO'));
      }
      return FakeAccountAdapter().defaultReply(r);
    });

FakeAccountAdapter _gig() => FakeAccountAdapter(handler: (r) {
      if (r.path == '/api/v1/gigs/catalogue') return envelope(gigs.catalogue());
      return FakeAccountAdapter().defaultReply(r);
    });
FakeAccountAdapter _feedback() => FakeAccountAdapter(handler: (r) {
      if (r.path == '/api/v1/support/tickets/$personId') {
        return envelope({
          'id': personId,
          'party_id': personId,
          'kind': 'FEEDBACK',
          'title': '待补件的问题',
          'current_status': 'NEEDS_INFO',
          'object_version': 3,
        });
      }
      if (r.path.endsWith('/history')) {
        return envelope({'items': [], 'next_cursor': null});
      }
      return FakeAccountAdapter().defaultReply(r);
    });
FakeAccountAdapter _infringement() => FakeAccountAdapter(handler: (r) {
      if (r.path == '/api/v1/infringement/cases/$invitationId') {
        return envelope({
          'id': invitationId,
          'current_status': 'NOTICE_DELIVERED',
          'object_version': 3,
          'notice': <String, Object?>{},
          'deliveries': <String, Object?>{},
          'restriction_active': true,
          'history': [
            {'action': 'FREEZE', 'at': '2026-11-30T07:00:01.123Z'}
          ],
        });
      }
      return FakeAccountAdapter().defaultReply(r);
    });
FakeAccountAdapter _redemption(bool fail) => FakeAccountAdapter(handler: (r) {
      if (r.path == '/api/v1/redemption/pools') {
        return fail
            ? envelope({'code': 'SERVICE_UNAVAILABLE'},
                status: 503, error: true)
            : envelope({'items': [], 'next_cursor': null});
      }
      return FakeAccountAdapter().defaultReply(r);
    });

typedef Scenario = ({
  String name,
  String route,
  String marker,
  FakeAccountAdapter Function() adapter,
  bool organization
});

void main() {
  testWidgets('业务编号短显示但可复制完整原编号', (t) async {
    String? copied;
    final messenger =
        TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
    messenger.setMockMethodCallHandler(SystemChannels.platform, (call) async {
      if (call.method == 'Clipboard.setData') {
        copied = call.arguments['text'] as String;
      }
      return null;
    });
    addTearDown(() =>
        messenger.setMockMethodCallHandler(SystemChannels.platform, null));
    await t.pumpWidget(MaterialApp(
        home: Scaffold(body: tradeReference('原订单编号', trade.orderId))));
    expect(find.text(trade.orderId), findsNothing);
    await t.tap(find.byTooltip('复制原订单编号'));
    await t.pump();
    expect(copied, trade.orderId);
  });
  final scenarios = <Scenario>[
    (
      name: 'cashier',
      route: '${cashierRoute}deposit',
      marker: '本次节点金额',
      adapter: () => readCashier(order: approvedOrder()),
      organization: false
    ),
    (
      name: 'guardian',
      route: '/contract-six/guardians?id=$invitationId',
      marker: '本次办理事项',
      adapter: _guardian,
      organization: false
    ),
    (
      name: 'wallet',
      route: '/wallet',
      marker: '可消费余额',
      adapter: _wallet,
      organization: false
    ),
    (
      name: 'points',
      route: '/wallet/points',
      marker: '当前可用晶钻',
      adapter: _wallet,
      organization: false
    ),
    (
      name: 'scout',
      route: '/wallet/scout',
      marker: '合格消费成长',
      adapter: _wallet,
      organization: false
    ),
    (
      name: 'license_catalog',
      route: '/licensing/catalog',
      marker: '回到那年夏天',
      adapter: _license,
      organization: true
    ),
    (
      name: 'license_detail',
      route: '/licensing/record?recordId=$productId',
      marker: '回到那年夏天',
      adapter: _license,
      organization: true
    ),
    (
      name: 'production',
      route: '/production/project?projectId=$productionProjectId',
      marker: '当前待办：审阅并确认当前剧本',
      adapter: () => productionAdapter(),
      organization: false
    ),
    (
      name: 'privacy',
      route: '/privacy/requests?view=request&recordId=${privacy.requestId}',
      marker: '本人提出申请',
      adapter: () => privacy.adapterFor('CLOSE_ACCOUNT', closure: true),
      organization: false
    ),
    (
      name: 'invoice',
      route: '/invoices?invoiceId=$invitationId',
      marker: '测试抬头',
      adapter: _invoice,
      organization: false
    ),
    (
      name: 'order',
      route: '/trade/record?recordId=${trade.orderId}',
      marker: '订单已核销金额（含余额）',
      adapter: () => readCashier(order: approvedOrder()),
      organization: false
    ),
    (
      name: 'payment',
      route: '/trade/record?recordId=${trade.paymentId}',
      marker: '测试环境的渠道回执',
      adapter: () => readCashier(
          payments: [trade.tradeData('PAYMENT', status: 'SUCCEEDED')]),
      organization: false
    ),
    (
      name: 'artist',
      route: '/artists/person?personId=${artists.personKey}',
      marker: '本人测试艺人',
      adapter: () => artists.artistAdapter(),
      organization: false
    ),
    (
      name: 'avatar',
      route:
          '/artists/avatar?personId=${artists.personKey}&avatarId=${artists.avatarKey}',
      marker: '本人的测试数字人',
      adapter: () => artists.artistAdapter(),
      organization: false
    ),
    (
      name: 'gig',
      route: '/gigs',
      marker: '合成品牌商单',
      adapter: _gig,
      organization: false
    ),
    (
      name: 'feedback',
      route: '/support/ticket?ticketId=$personId',
      marker: '待补件的问题',
      adapter: _feedback,
      organization: false
    ),
    (
      name: 'infringement',
      route: '/contract-six/infringement?id=$invitationId',
      marker: '限制内容使用',
      adapter: _infringement,
      organization: false
    ),
    (
      name: 'redemption_empty',
      route: '/redemption?view=pools',
      marker: '暂无已审开放活动',
      adapter: () => _redemption(false),
      organization: false
    ),
    (
      name: 'redemption_error',
      route: '/redemption?view=pools',
      marker: '服务暂时不可用',
      adapter: () => _redemption(true),
      organization: false
    ),
    (
      name: 'settings',
      route: '/settings',
      marker: '帮助与反馈',
      adapter: () => FakeAccountAdapter(),
      organization: false
    ),
    (
      name: 'organization_owner',
      route: '/my',
      marker: '经营与收益',
      adapter: () => FakeAccountAdapter(),
      organization: true
    ),
    (
      name: 'organization_member',
      route: '/my',
      marker: '经营与收益',
      adapter: () => FakeAccountAdapter(),
      organization: true
    ),
  ];
  for (final variant in [
    (width: 390.0, scale: 1.0),
    (width: 320.0, scale: 2.0)
  ]) {
    for (final scenario in scenarios) {
      testWidgets(
          'V5.2 业务 ${scenario.name} ${variant.width.toInt()}/${variant.scale}',
          (t) async {
        final adapter = scenario.adapter();
        final s = (await t.runAsync(() => scenario.organization
            ? contractSession(adapter,
                owner: scenario.name != 'organization_member')
            : buyerSession(adapter)))!;
        if (scenario.name.startsWith('organization_')) {
          final organization = identity(orgId,
              owner: scenario.name == 'organization_owner', name: '青禾制作工作室');
          organization['party']['current_status'] = 'ACTIVE';
          s.select(organization);
        }
        SharedPreferences.setMockInitialValues({'onboarding_seen_v12_3': true});
        final size = Size(variant.width, 838);
        t.view.physicalSize = size;
        t.view.devicePixelRatio = 1;
        t.view.padding = const FakeViewPadding(top: 32, bottom: 10);
        t.platformDispatcher.defaultRouteNameTestValue = scenario.route;
        t.platformDispatcher.textScaleFactorTestValue = variant.scale;
        addTearDown(t.view.reset);
        addTearDown(t.platformDispatcher.clearDefaultRouteNameTestValue);
        addTearDown(t.platformDispatcher.clearTextScaleFactorTestValue);
        if (capture) await t.runAsync(loadVisualFonts);
        final legacy = UserProvider();
        await legacy.restore();
        final boundary = GlobalKey();
        await t.pumpWidget(RepaintBoundary(
            key: boundary,
            child: MultiProvider(providers: [
              ChangeNotifierProvider.value(value: s),
              ChangeNotifierProvider.value(value: legacy)
            ], child: const JingjingShangriApp())));
        await frames(t);
        expect(t.takeException(), isNull, reason: '初始布局 ${scenario.name}');
        await saveCurrent(
            t, boundary, '${variant.width.toInt()}_${scenario.name}', size);
        final target = scenario.name == 'guardian'
            ? find.widgetWithText(
                DropdownButtonFormField<String>, scenario.marker)
            : find.textContaining(scenario.marker);
        if (target.evaluate().isEmpty) {
          await t.scrollUntilVisible(target, 250,
              scrollable: find.byType(Scrollable).first);
        }
        await reveal(t, target.first);
        expect(target.hitTestable(), findsWidgets, reason: scenario.marker);
        await saveCurrent(t, boundary,
            '${variant.width.toInt()}_${scenario.name}_section', size);
        if (scenario.name.startsWith('organization_')) {
          final owner = scenario.name == 'organization_owner';
          expect(find.text('当前身份 · 青禾制作工作室（${owner ? '机构负责人' : '机构成员'}）'),
              findsOneWidget);
          await t.tap(target.hitTestable().first);
          await frames(t);
          final mcn = find.text('MCN 经营与委派');
          await reveal(t, mcn);
          expect(mcn.hitTestable(), findsOneWidget);
          expect(
              adapter.requests.where((r) => r.path == '/api/v1/wallet/summary'),
              isEmpty);
          await saveCurrent(t, boundary,
              '${variant.width.toInt()}_${scenario.name}_mcn', size);
        }
        if (scenario.name == 'cashier') {
          expect(cashierAction(t).onPressed, isNull, reason: '未明确核对金额不可办理');
        }
        expect(t.takeException(), isNull, reason: '业务内容 ${scenario.name}');
        expect(
            adapter.requests.where((r) =>
                r.method != 'GET' &&
                [
                  '/api/v1/trade/',
                  '/api/v1/guardians/',
                  '/api/v1/wallet/',
                  '/api/v1/licensing/',
                  '/api/v1/production/',
                  '/api/v1/privacy/',
                  '/api/v1/invoices/',
                  '/api/v1/artists/',
                  '/api/v1/gigs/',
                  '/api/v1/support/',
                  '/api/v1/infringement/',
                  '/api/v1/redemption/'
                ].any(r.path.startsWith)),
            isEmpty);
        await t.pumpWidget(const SizedBox.shrink());
        await frames(t);
      });
    }
  }
}
