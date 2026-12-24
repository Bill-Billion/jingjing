import 'dart:async';

import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:jingjingshangri_app/account/account_theme.dart';
import 'package:jingjingshangri_app/account/account_theme_dark.dart';
import 'package:jingjingshangri_app/account/account_theme_white.dart';
import 'package:jingjingshangri_app/artists/artists_pages.dart';
import 'package:jingjingshangri_app/customization/customization_page.dart';
import 'package:jingjingshangri_app/production/manual_sample_page.dart';
import 'package:provider/provider.dart';

import '../account/fake_account_api.dart';
import 'artists_fixtures.dart';
import 'artists_widgets_test.dart' as view;
import '../customization/customization_fixtures.dart' as stories;

void main() {
  const page = ArtistPersonPage(personId: personKey);
  final failure =
      () => envelope({'code': 'SERVICE_UNAVAILABLE'}, status: 503, error: true);

  testWidgets('Q1-01 保留获准资料，目录故障不启用服务，重试重新核权并恢复', (t) async {
    var offline = true;
    final a = artistAdapter(
        override: (r) =>
            offline && r.path.endsWith('/services') ? failure() : null);
    final s = (await t.runAsync(() => artistSession(a)))!;
    await view.host(t, s, page);
    expect(find.text('本人档案'), findsOneWidget);
    expect(find.textContaining('检查网络'), findsNothing);
    final service = find.widgetWithText(OutlinedButton, '查看已审创建与托管服务');
    await view.show(t, service);
    expect(t.widget<OutlinedButton>(service).onPressed, isNull);
    offline = false;
    await t.drag(find.byType(Scrollable).first, const Offset(0, 3500));
    await t.pumpAndSettle();
    await view.press(t, find.text('重试服务目录'));
    expect(find.textContaining('服务目录暂时'), findsNothing);
    expect(a.requests.where((r) => r.path.endsWith('/services')), hasLength(2));
    expect(a.requests.where((r) => r.path.endsWith('/people/$personKey')),
        hasLength(2));
    await view.show(t, service);
    expect(t.widget<OutlinedButton>(service).onPressed, isNotNull);
  });

  testWidgets('Q1-01 档案503不请求目录，恢复后失权清除旧资料', (t) async {
    var status = 503;
    final a = artistAdapter(
        override: (r) => r.path.endsWith('/people/$personKey') && status != 200
            ? envelope(
                {'code': status == 403 ? 'FORBIDDEN' : 'SERVICE_UNAVAILABLE'},
                status: status, error: true)
            : null);
    final s = (await t.runAsync(() => artistSession(a)))!;
    await view.host(t, s, page);
    expect(find.textContaining('艺人档案服务暂时'), findsOneWidget);
    expect(a.requests.where((r) => r.path.endsWith('/services')), isEmpty);
    status = 200;
    await view.press(t, find.text('重新读取本人档案'));
    expect(find.text('本人档案'), findsOneWidget);
    status = 403;
    await view.press(t, find.text('重新读取本人档案'));
    expect(find.text('本人档案'), findsNothing);
    expect(find.text('本人的测试数字人'), findsNothing);
    expect(s.artistsAccessDenied, isTrue);
  });

  testWidgets('Q1-01 本人目录晚到不得覆盖切换后的机构受托视图', (t) async {
    final wait = Completer<ResponseBody>();
    final a = artistAdapter(
        override: (r) => r.path.endsWith('/services') ? wait.future : null);
    final s = (await t.runAsync(() => artistSession(a)))!;
    await t.pumpWidget(ChangeNotifierProvider.value(
        value: s, child: const MaterialApp(home: page)));
    for (var i = 0; i < 12; i++) {
      await t.pump(const Duration(milliseconds: 40));
    }
    expect(find.text('本人档案'), findsOneWidget);
    s.select(identity(orgId));
    await t.pumpAndSettle();
    wait.complete(failure());
    await t.pumpAndSettle();
    expect(find.text('当前为机构获托办理'), findsOneWidget);
    expect(find.text('本人档案'), findsNothing);
    expect(find.text('重试服务目录'), findsNothing);
    expect(a.requests.where((r) => r.path.endsWith('/services')), hasLength(1));
  });

  testWidgets('Q1-01 同页第二次读取已成功，第一次失败不得清空新档案', (t) async {
    final slow = Completer<ResponseBody>();
    var reads = 0;
    final a = artistAdapter(override: (r) =>
        r.path.endsWith('/people/$personKey') && ++reads == 1
            ? slow.future
            : null);
    final s = (await t.runAsync(() => artistSession(a)))!;
    await t.pumpWidget(ChangeNotifierProvider.value(
        value: s, child: const MaterialApp(home: page)));
    await t.pump(const Duration(milliseconds: 100));
    expect(reads, 1);
    final dynamic profile = t.state(find.byWidgetPredicate(
        (w) => w.runtimeType.toString() == '_Person'));
    unawaited(profile.load() as Future<void>);
    await t.pumpAndSettle();
    expect(reads, 2);
    expect(find.text('本人档案'), findsOneWidget);
    slow.complete(failure());
    await t.pumpAndSettle();
    expect(find.text('本人档案'), findsOneWidget);
    expect(find.textContaining('艺人档案服务暂时'), findsNothing);
    expect(t.takeException(), isNull);
  });

  for (final logout in [false, true]) {
    testWidgets('Q1-01 迟到目录不能恢复已失权档案 logout=$logout', (t) async {
      final slow = Completer<ResponseBody>();
      var revoked = false;
      final a = artistAdapter(override: (r) {
        if (r.path.endsWith('/services')) return slow.future;
        if (revoked && r.path.endsWith('/people/$personKey')) {
          return envelope({'code': 'FORBIDDEN'}, status: 403, error: true);
        }
        return null;
      });
      final s = (await t.runAsync(() => artistSession(a)))!;
      await t.pumpWidget(ChangeNotifierProvider.value(
          value: s, child: const MaterialApp(home: page)));
      for (var i = 0; i < 12; i++) {
        await t.pump(const Duration(milliseconds: 40));
      }
      expect(find.text('本人档案'), findsOneWidget);
      if (logout) {
        unawaited(s.logout());
      } else {
        revoked = true;
        final dynamic profile = t.state(find.byWidgetPredicate(
            (w) => w.runtimeType.toString() == '_Person'));
        unawaited(profile.load() as Future<void>);
      }
      await t.pumpAndSettle();
      expect(find.text('本人档案'), findsNothing);
      slow.complete(failure());
      await t.pumpAndSettle();
      expect(find.text('重试服务目录'), findsNothing);
      expect(find.text('本人档案'), findsNothing);
      expect(t.takeException(), isNull);
    });
  }

  for (final id in ['', 'bad']) {
    testWidgets('Q1-05 无效样片编号不读取或索要他人账号 [$id]', (t) async {
      final a = artistAdapter();
      final s = (await t.runAsync(() => artistSession(a)))!;
      await view.host(t, s, ManualSamplePage(requestId: id));
      expect(find.textContaining('缺少有效的需求编号'), findsOneWidget);
      expect(find.textContaining('对方提供'), findsNothing);
      expect(
          a.requests.where((r) => r.path.contains('manual-sample')), isEmpty);
      await view.press(t, find.text('返回我的需求'));
      expect(ModalRoute.of(t.element(find.text('真实结果页入口')))?.settings.name,
          '/customization');
    });
  }

  testWidgets('Q1-06 三种外层主题下编辑器标题均与背景区分', (t) async {
    for (final theme in [
      AccountTheme.data,
      AccountThemeWhite.data,
      AccountThemeDark.data
    ]) {
      late FakeAccountAdapter a;
      a = FakeAccountAdapter(
          handler: (r) => r.path.endsWith('/customization-categories')
              ? envelope({
                  'items': [stories.category()]
                })
              : a.defaultReply(r));
      final s = (await t.runAsync(() => stories.storySession(a)))!;
      await t.pumpWidget(ChangeNotifierProvider.value(
          value: s,
          child: MaterialApp(
              theme: theme,
              home: CustomizationPage(key: UniqueKey(), createNew: true))));
      await t.pumpAndSettle();
      final element = t.element(find.text('定制故事需求'));
      final color = DefaultTextStyle.of(element).style.color!;
      final bg = Theme.of(element).appBarTheme.backgroundColor!;
      expect((color.computeLuminance() + 0.05) / (bg.computeLuminance() + 0.05),
          greaterThan(4.5));
    }
  });
}
