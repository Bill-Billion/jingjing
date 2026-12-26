// V5.2 12.26 Figma candidate: use the current AppShell, not historical
// MainScaffold. All media/identity/notifications are isolated fixture data.
// A normal test run checks interaction and layout. Pass V52_CAPTURE=true
// (dart-define) to save optional current-build PNGs for manual design comparison.
import 'dart:io';
import 'dart:ui' as ui;
import 'package:crypto/crypto.dart';
import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:provider/provider.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:jingjingshangri_app/app.dart';
import 'package:jingjingshangri_app/navigation/app_shell.dart';
import 'package:jingjingshangri_app/services/user_provider.dart';
import '../account/fake_account_api.dart';
import '../artists/artists_fixtures.dart'
    show assetKey, publicMediaData, publicMediaItemData;
import '../auditions/auditions_fixtures.dart' show auditionPublic;
import '../operations/identity_notifications_test.dart' show feedItem, snapshot;
import '../plaza/plaza_data_test.dart' show plazaArtist, plazaNotice;
import '../stock/stock_media_test.dart' show stockMediaData;
import '../stock/stock_test.dart' show stockOffer;
import '../trade/trade_api_test.dart' show buyerSession;
import 'app_navigation_test.dart' show expectFiveTabs, frames;

const capture = bool.fromEnvironment('V52_CAPTURE');
const recordIds = [
  'b1000000-0000-4000-8000-000000000001',
  'b1000000-0000-4000-8000-000000000002',
  'b1000000-0000-4000-8000-000000000003',
];

Future<void> loadVisualFonts() async {
  for (final asset in const [
    ('V52Inter', 'assets/fonts/Inter-variable.ttf'),
    ('NotoSansSC', 'assets/fonts/NotoSansSC.ttf'),
    ('EditorialIcons', 'assets/fonts/EditorialIcons.ttf'),
    ('MaterialIcons', 'fonts/MaterialIcons-Regular.otf'),
  ]) {
    final loader = FontLoader(asset.$1)..addFont(rootBundle.load(asset.$2));
    await loader.load();
  }
}

FakeAccountAdapter visualAdapter() {
  final coverBytes = [
    for (final path in [
      'scene_wedding.jpg',
      'scene_graduation.jpg',
      'scene_birthday.jpg'
    ])
      File('assets/images/$path').readAsBytesSync(),
  ];
  final portrait = File('assets/images/artist_1.jpg').readAsBytesSync();
  late FakeAccountAdapter adapter;
  adapter = FakeAccountAdapter(handler: (r) {
    if (r.path == '/api/v1/stock/catalog') {
      return envelope({
        'items': [
          for (var i = 0; i < recordIds.length; i++)
            stockOffer()
              ..['id'] = recordIds[i]
              ..['title'] = ['雨巷来信', '镜头背后的夏天', '海风来信'][i],
        ],
        'next_cursor': null
      });
    }
    if (r.path.startsWith('/api/v1/stock/catalog/')) {
      final parts = r.path.split('/');
      final i = recordIds.indexOf(parts[5]);
      if (i >= 0 && r.path.endsWith('/media')) {
        final data = stockMediaData();
        data['listing_id'] = recordIds[i];
        data['cover'] = {
          ...data['cover'],
          'width': 540,
          'height': 540,
          'byte_size': coverBytes[i].length,
          'content_sha256': sha256.convert(coverBytes[i]).toString(),
        };
        return envelope(data);
      }
      if (i >= 0 && r.path.endsWith('/cover')) {
        return ResponseBody.fromBytes(coverBytes[i], 200, headers: {
          'content-type': ['image/jpeg']
        });
      }
    }
    if (r.path == '/api/v1/artists/catalog') {
      return envelope({
        'items': [plazaArtist(name: '林知夏', city: '上海')],
        'next_cursor': null
      });
    }
    if (r.path.startsWith('/api/v1/artists/catalog/') &&
        r.path.endsWith('/media')) {
      return envelope(publicMediaData(
          primary: assetKey,
          items: [publicMediaItemData(type: 'image/jpeg', bytes: portrait)]));
    }
    if (r.path.endsWith('/assets/$assetKey/content')) {
      return ResponseBody.fromBytes(portrait, 200, headers: {
        'content-type': ['application/octet-stream']
      });
    }
    if (r.path == '/api/v1/auditions/catalog') {
      final artist = plazaArtist();
      return envelope({
        'items': [
          auditionPublic()
            ..['title'] = '林知夏 · 短片角色试镜'
            ..['person_id'] = artist['person_id']
            ..['avatar_id'] = artist['avatar_id'],
        ],
        'next_cursor': null
      });
    }
    if (r.path == '/api/v1/notices/catalog') {
      final row = plazaNotice();
      row['notice']['title'] = '《晚风来信》招募女二';
      row['notice']['city'] = '长沙';
      return envelope({
        'items': [row],
        'next_cursor': null
      });
    }
    if (r.path.endsWith('/notifications/unread')) return envelope(snapshot());
    if (r.path.endsWith('/notifications/feed')) {
      return envelope({
        'items': [feedItem()],
        'next_cursor': null
      });
    }
    return adapter.defaultReply(r);
  });
  return adapter;
}

Future<void> saveCurrent(
    WidgetTester t, GlobalKey boundary, String name, Size size) async {
  final render =
      boundary.currentContext!.findRenderObject()! as RenderRepaintBoundary;
  expect(render.size, size);
  if (!capture) return;
  await t.runAsync(() async {
    final image = await render.toImage(pixelRatio: 1);
    try {
      expect(image.width, size.width.toInt());
      expect(image.height, size.height.toInt());
      final bytes = (await image.toByteData(format: ui.ImageByteFormat.png))!;
      final dir = Directory('build/shots/v52_current')
        ..createSync(recursive: true);
      File('${dir.path}/$name.png')
          .writeAsBytesSync(bytes.buffer.asUint8List());
    } finally {
      image.dispose();
    }
  });
}

void main() {
  for (final variant in [
    (width: 390.0, scale: 1.0),
    (width: 320.0, scale: 2.0),
  ]) {
    testWidgets('V5.2 当前五栏 ${variant.width.toInt()} / ${variant.scale}倍字',
        (t) async {
      final adapter = visualAdapter();
      final session = (await t.runAsync(() => buyerSession(adapter)))!;
      session.account!['display_name'] = '林小满';
      SharedPreferences.setMockInitialValues({'onboarding_seen_v12_3': true});
      final size = Size(variant.width, 838);
      t.view.physicalSize = size;
      t.view.devicePixelRatio = 1;
      // Model platform insets; no fabricated system clock/status bar pixels.
      t.view.padding = const FakeViewPadding(top: 32, bottom: 10);
      t.platformDispatcher.defaultRouteNameTestValue = '/square';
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
          ChangeNotifierProvider.value(value: session),
          ChangeNotifierProvider.value(value: legacy),
        ], child: const JingjingShangriApp()),
      ));
      const tabs = ['plaza', 'audition', 'notices', 'notifications', 'mine'];
      for (var i = 0; i < tabs.length; i++) {
        await frames(t);
        await t.tap(find.byKey(Key('app-tab-$i')));
        await frames(t);
        if (capture) {
          for (var j = 0; j < 12; j++) {
            await t.runAsync(
                () => Future<void>.delayed(const Duration(milliseconds: 20)));
            await t.pump(const Duration(milliseconds: 100));
          }
        }
        expectFiveTabs();
        expect(
            t.widget<NavigationBar>(find.byType(NavigationBar)).selectedIndex,
            i);
        expect(t.takeException(), isNull, reason: tabs[i]);
        expect(find.byType(AppShell), findsOneWidget);
        await saveCurrent(
            t, boundary, '${variant.width.toInt()}_${tabs[i]}', size);
      }
      expect(
          adapter.requests.where((r) =>
              r.method == 'POST' &&
              (r.path.contains('/payments') || r.path.contains('/refunds'))),
          isEmpty);
      await t.pumpWidget(const SizedBox.shrink());
    });
  }
}
