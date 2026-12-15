import 'dart:async';

import 'package:dio/dio.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:jingjingshangri_app/account/account_api.dart';
import 'package:jingjingshangri_app/account/account_session.dart';
import 'package:provider/provider.dart';
import 'package:jingjingshangri_app/auditions/audition_location.dart';
import 'package:jingjingshangri_app/auditions/auditions_api.dart';
import 'package:jingjingshangri_app/auditions/auditions_pages.dart';

import '../account/fake_account_api.dart';
import '../stock/v5_test_host.dart';
import '../trade/trade_api_test.dart' show buyerSession;
import 'auditions_city_filter_test.dart' show cityField;
import 'auditions_fixtures.dart';

// In-memory buyer/seller fixture. Seller-side approval and declaration are
// represented as arrangement, while the response contains only public data.
const origin = {'latitude_grid': 3000, 'longitude_grid': 12000};
const fixture = (
  buyer: (id: accountId, ageBand: 'ADULT'),
  seller: (
    id: '99999999-9999-4999-8999-999999999999',
    ageBand: 'ADULT',
    status: 'PUBLISHED',
    approved: true,
    publicBooking: true,
    grid: origin,
  ),
  cursor: 'scan-position.filtered-and-signed',
);

Map<String, dynamic> publicOfflineOffer() {
  final future = DateTime.now().toUtc().add(const Duration(days: 2));
  return {
    ...(auditionPublic(publicPrice: false)
      ..remove('public_booking')
      ..remove('public_consent_id')
      ..remove('rule_id')
      ..remove('terms')),
    'title': '合成卖家的公开线下试镜',
    'city': '郑州',
    'mode': 'OFFLINE',
    'slots': [
      {
        'starts_at': future.toIso8601String(),
        'ends_at': future.add(const Duration(hours: 1)).toIso8601String()
      }
    ]
  };
}

ResponseBody nearbyReply({
  String? city = '郑州',
  String? next,
  bool empty = false,
  int distance = 0,
}) =>
    envelope({
      'basis': 'DECLARED_SERVICE_AREA_GRID',
      'approximate': true,
      'distance_unit': 'KM_CEILING',
      'city': city,
      'max_distance_km': 100,
      'items': [
        if (!empty)
          {
            'offer': publicOfflineOffer(),
            'distance_km': distance,
          }
      ],
      'next_cursor': next,
    });

const manualPath = '/api/v1/auditions/catalog';
ResponseBody manual() => envelope({
      'items': [auditionPublic()],
      'next_cursor': null,
    });

class LocationHarness {
  LocationHarness({
    this.fix = origin,
    this.available = true,
  }) {
    messenger.setMockMethodCallHandler(channel, (call) async {
      calls.add(call.method);
      return switch (call.method) {
        'acquire' => fix,
        'available' => available,
        'cancel' => null,
        _ => throw StateError(call.method),
      };
    });
    addTearDown(() {
      messenger.setMockMethodCallHandler(channel, null);
    });
  }
  static const channel = MethodChannel('jingjingshangri/audition_location');
  final messenger =
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
  final Map<String, int>? fix;
  bool available;
  final calls = <String>[];
}

List<RequestOptions> distanceRequests(FakeAccountAdapter adapter) =>
    adapter.requests
        .where((r) => r.path == auditionDistanceSearchPath)
        .toList();

Future<void> catalogHost(
    WidgetTester tester, AccountSession session, String city) async {
  tester.view.physicalSize = const Size(390, 844);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);
  await tester.pumpWidget(ChangeNotifierProvider.value(
      value: session,
      child: MaterialApp(
        home: AuditionsPage(initialCity: city),
        onGenerateRoute: (settings) {
          final path = Uri.parse(settings.name!);
          expect(path.path, '/auditions/book');
          expect(path.queryParameters['offerId'], auditionOfferId);
          return MaterialPageRoute<void>(
              builder: (_) => AuditionsPage(
                    mode: 'book',
                    id: path.queryParameters['offerId'],
                  ));
        },
      )));
  await frames(tester);
}

Future<void> click(WidgetTester t, String label) async {
  final finder = find.text(label);
  await reveal(t, finder);
  await t.tap(finder);
  await frames(t);
}

Future<void> consent(WidgetTester t) async {
  await click(t, '查找附近试镜');
  await click(t, '同意并查找');
}

void main() {
  test('platform contract accepts canonical integer cells only', () {
    expect(AuditionGrid.fromPlatform(origin)?.toJson(), origin);
    expect(
        AuditionGrid.fromPlatform({'latitude_grid': 9000, 'longitude_grid': 0}),
        isNotNull);
    expect(
        AuditionGrid.fromPlatform({
          'latitude_grid': 9000,
          'longitude_grid': -18000,
        }),
        isNull);
    expect(
        AuditionGrid.fromPlatform({
          'latitude_grid': 3000,
          'longitude_grid': 18000,
        }),
        isNull);
    expect(
        AuditionGrid.fromPlatform({
          'latitude_grid': 30.0004,
          'longitude_grid': 12000,
        }),
        isNull);
  });

  test('distance response fails closed; ephemeral failure creates no retry',
      () async {
    var calls = 0;
    final adapter = FakeAccountAdapter(handler: (r) {
      if (r.path == auditionDistanceSearchPath) {
        return ++calls == 1
            ? nearbyReply(distance: 101)
            : envelope({'code': 'UNAVAILABLE'}, status: 503, error: true);
      }
      return FakeAccountAdapter().defaultReply(r);
    });
    final session = await buyerSession(adapter);
    addTearDown(session.dispose);
    final api = AuditionsApi(session);
    addTearDown(api.dispose);
    Future<void> query() => api.nearby(
        origin: AuditionGrid.fromPlatform(origin)!, city: '', keyword: '');
    await expectLater(query(), throwsA(isA<AccountError>()));
    await expectLater(query(), throwsA(isA<AccountError>()));
    expect(session.pending('POST', auditionDistanceSearchPath), isNull);
    expect(distanceRequests(adapter), hasLength(2));
    for (final r in distanceRequests(adapter)) {
      expect(r.data, isNot(contains('city')));
      expect(r.data, isNot(contains('q')));
      expect(r.headers, isNot(contains('Idempotency-Key')));
    }
  });

  testWidgets(
      'contextual consent, bearer-only empty-page continuation and booking',
      (t) async {
    final location = LocationHarness();
    var pages = 0;
    final adapter = FakeAccountAdapter(handler: (r) {
      if (r.path == auditionDistanceSearchPath) {
        expect(fixture.buyer.id, isNot(fixture.seller.id));
        expect(fixture.buyer.ageBand, 'ADULT');
        expect(fixture.seller.ageBand, 'ADULT');
        expect(fixture.seller.status, 'PUBLISHED');
        expect(fixture.seller.approved, isTrue);
        expect(fixture.seller.publicBooking, isTrue);
        expect(
            DateTime.parse(publicOfflineOffer()['slots'][0]['ends_at'])
                .isAfter(DateTime.now()),
            isTrue);
        expect(r.headers['Authorization'], startsWith('Bearer '));
        expect(r.headers, isNot(contains('X-Acting-Party')));
        expect(r.headers, isNot(contains('Idempotency-Key')));
        expect(r.queryParameters, isEmpty);
        expect(r.method, 'POST');
        expect(r.data, {
          'origin': fixture.seller.grid,
          'consent': {
            'purpose': 'PUBLIC_AUDITION_DISTANCE',
            'notice_version': 'audition-distance-v1',
            'accepted': true,
          },
          'max_distance_km': 100,
          'city': '郑州',
          'limit': 20,
          if (++pages > 1) 'cursor': fixture.cursor,
        });
        return (r.data as Map)['cursor'] == fixture.cursor
            ? nearbyReply()
            : nearbyReply(empty: true, next: fixture.cursor);
      }
      if (r.path == manualPath) {
        return envelope({
          'items': [publicOfflineOffer()],
          'next_cursor': null,
        });
      }
      return FakeAccountAdapter().defaultReply(r);
    });
    final session = (await t.runAsync(() => buyerSession(adapter)))!;
    addTearDown(session.dispose);
    await catalogHost(t, session, '郑州');
    await click(t, '查找附近试镜');
    expect(location.calls, isEmpty);
    expect(distanceRequests(adapter), isEmpty);
    await click(t, '继续按城市查找');
    expect(location.calls, isEmpty);
    await consent(t);
    expect(find.text('本页暂无匹配方案，可以继续查找下一页。'), findsOneWidget);
    await click(t, '继续读取下一页');
    expect(location.calls.where((m) => m == 'acquire'), hasLength(1));
    expect(distanceRequests(adapter), hasLength(2));
    await reveal(t, find.text('距声明服务区域约 0 公里'));
    expect(find.text('距声明服务区域约 0 公里'), findsOneWidget);
    await click(t, '约试镜 ↗');
    expect(find.text('约一次试镜'), findsWidgets);
  }, variant: TargetPlatformVariant({TargetPlatform.android}));

  testWidgets(
      'denial and an unsupported platform preserve city browsing and booking',
      (t) async {
    final location = LocationHarness(fix: null);
    final adapter = FakeAccountAdapter(
        handler: (r) => r.path == manualPath
            ? manual()
            : FakeAccountAdapter().defaultReply(r));
    final session = (await t.runAsync(() => buyerSession(adapter)))!;
    addTearDown(session.dispose);
    await catalogHost(t, session, '郑州');
    await consent(t);
    expect(find.text('未取得粗略位置，可继续按城市查找。'), findsOneWidget);
    expect(location.calls, ['acquire']);
    expect(distanceRequests(adapter), isEmpty);
    await t.enterText(cityField, '上海');
    await click(t, '按城市查找');
    expect(adapter.requests.last.queryParameters['city'], '上海');

    await t.pumpWidget(const SizedBox.shrink());
    debugDefaultTargetPlatformOverride = TargetPlatform.iOS;
    try {
      await catalogHost(t, session, '');
      expect(find.text('查找附近试镜'), findsNothing);
      await click(t, '约试镜 ↗');
      expect(find.text('约一次试镜'), findsWidgets);
      expect(distanceRequests(adapter), isEmpty);
    } finally {
      debugDefaultTargetPlatformOverride = TargetPlatform.android;
    }
  }, variant: TargetPlatformVariant({TargetPlatform.android}));

  testWidgets(
      'keyword/city changes discard old data and cursor, including slow responses',
      (t) async {
    LocationHarness();
    final old = Completer<ResponseBody>();
    final adapter = FakeAccountAdapter(handler: (r) {
      if (r.path == auditionDistanceSearchPath) {
        final body = r.data as Map;
        return body['q'] == null
            ? old.future
            : nearbyReply(city: '上海', distance: 7);
      }
      return r.path == manualPath
          ? manual()
          : FakeAccountAdapter().defaultReply(r);
    });
    final session = (await t.runAsync(() => buyerSession(adapter)))!;
    addTearDown(session.dispose);
    await catalogHost(t, session, '郑州');
    await consent(t);
    await t.enterText(cityField, '上海');
    final keywordField = find.widgetWithText(TextField, '附近试镜关键词');
    await reveal(t, keywordField);
    await t.enterText(keywordField, ' 合成 ');
    await click(t, '更新附近结果');
    expect((distanceRequests(adapter).last.data as Map)['city'], '上海');
    expect((distanceRequests(adapter).last.data as Map)['q'], '合成');
    expect(distanceRequests(adapter).last.data, isNot(contains('cursor')));
    old.complete(nearbyReply(next: fixture.cursor));
    await frames(t);
    await reveal(t, find.text('距声明服务区域约 7 公里'));
    expect(find.text('距声明服务区域约 0 公里'), findsNothing);
    expect(find.text('继续读取下一页'), findsNothing);
  }, variant: TargetPlatformVariant({TargetPlatform.android}));

  testWidgets('foreground permission change drops cursor and in-flight results',
      (t) async {
    final location = LocationHarness();
    final late = Completer<ResponseBody>();
    final adapter = FakeAccountAdapter(handler: (r) {
      if (r.path == auditionDistanceSearchPath) {
        return (r.data as Map)['cursor'] == null
            ? nearbyReply(next: fixture.cursor)
            : late.future;
      }
      return r.path == manualPath
          ? manual()
          : FakeAccountAdapter().defaultReply(r);
    });
    final session = (await t.runAsync(() => buyerSession(adapter)))!;
    addTearDown(session.dispose);
    await catalogHost(t, session, '郑州');
    await consent(t);
    await click(t, '继续读取下一页');
    location.available = false;
    t.binding.handleAppLifecycleStateChanged(AppLifecycleState.inactive);
    t.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
    await frames(t);
    late.complete(nearbyReply(distance: 5));
    await frames(t);
    expect(find.text('定位权限或服务不可用，已恢复按城市查找。'), findsOneWidget);
    expect(find.textContaining('距声明服务区域'), findsNothing);
    expect(find.text('继续读取下一页'), findsNothing);
    expect(adapter.requests.where((r) => r.path == manualPath), hasLength(2));
    expect(distanceRequests(adapter), hasLength(2));
  }, variant: TargetPlatformVariant({TargetPlatform.android}));

  testWidgets(
      'known youth catalogue denial leaves the guardian route available',
      (t) async {
    final location = LocationHarness();
    final adapter = FakeAccountAdapter(
        handler: (r) => r.path == manualPath
            ? envelope({'code': 'MINOR_OPERATION_RESTRICTED'},
                status: 403, error: true)
            : FakeAccountAdapter().defaultReply(r));
    final session = (await t.runAsync(() => buyerSession(adapter)))!;
    addTearDown(session.dispose);
    await catalogHost(t, session, '');
    expect(find.text(youthCatalogueNotice), findsOneWidget);
    expect(find.text('查看监护管理'), findsOneWidget);
    expect(find.text('查找附近试镜'), findsNothing);
    expect(session.auditionsAccessDenied, isFalse);
    expect(session.isDomainDenied('/api/v1/guardians/'), isFalse);
    expect(location.calls, isEmpty);
  }, variant: TargetPlatformVariant({TargetPlatform.android}));

  testWidgets('changing acting identity discards in-flight location results',
      (t) async {
    LocationHarness();
    final late = Completer<ResponseBody>();
    final adapter = FakeAccountAdapter(handler: (r) {
      if (r.path == auditionDistanceSearchPath) return late.future;
      return r.path == manualPath
          ? manual()
          : FakeAccountAdapter().defaultReply(r);
    });
    final session = (await t.runAsync(() => buyerSession(adapter)))!;
    addTearDown(session.dispose);
    await catalogHost(t, session, '郑州');
    await consent(t);
    session.select(identity(orgId));
    await frames(t);
    late.complete(nearbyReply(next: fixture.cursor));
    await frames(t);
    expect(find.textContaining('距声明服务区域'), findsNothing);
    expect(find.text('继续读取下一页'), findsNothing);
    expect(distanceRequests(adapter), hasLength(1));
    expect(adapter.requests.where((r) => r.path == manualPath), hasLength(2));
  }, variant: TargetPlatformVariant({TargetPlatform.android}));
}
