import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:jingjingshangri_app/account/account_api.dart';
import 'package:jingjingshangri_app/account/read_failure_widgets.dart';
import 'package:jingjingshangri_app/licensing/license_pages.dart';
import 'package:jingjingshangri_app/production/production_api.dart';
import 'package:jingjingshangri_app/production/production_models.dart';
import 'package:jingjingshangri_app/production/production_pages.dart';
import '../account/fake_account_api.dart';
import '../navigation/app_navigation_test.dart' as nav;
import '../trade/trade_api_test.dart' show buyerSession;
import '../trade/trade_fixtures.dart';
import '../trade/business_contract_test.dart' show covered;
import 'production_api_test.dart' show feedbackPath;
import 'production_fixtures.dart';

Future<void> quickFrames(WidgetTester tester) async {
  for (var i = 0; i < 8; i++) {
    await tester.pump(const Duration(milliseconds: 50));
  }
}

Future<void> reveal(WidgetTester tester, Finder finder) async {
  FocusManager.instance.primaryFocus?.unfocus();
  await tester.pump(const Duration(milliseconds: 100));
  if (finder.evaluate().isEmpty) {
    tester
        .state<ScrollableState>(find.byType(Scrollable).first)
        .position
        .jumpTo(0);
    await tester.pump();
    await tester.scrollUntilVisible(finder, 250,
        scrollable: find.byType(Scrollable).first);
  } else {
    await tester.ensureVisible(finder);
  }
  await tester.pump();
  await tester.ensureVisible(finder);
  await tester.pump(const Duration(milliseconds: 100));
}

void main() {
  for (final status in [403, 404]) {
    testWidgets('制作拒绝读取$status用C08，不猜下架或过期，原权限重核后才重新读取', (tester) async {
      var unavailable = true;
      final adapter = productionAdapter(
          override: (r) => unavailable &&
                  r.path == '/api/v1/production/records/$productionProjectId'
              ? envelope({'code': 'NOT_FOUND'}, status: status, error: true)
              : null);
      final s = (await tester.runAsync(() => buyerSession(adapter)))!;
      await nav.openApp(tester, s,
          route: '/production/project?projectId=$productionProjectId');
      expect(find.byType(ReadAccessDeniedPage), findsOneWidget);
      expect(find.byType(ReadSessionExpiredPage), findsNothing);
      expect(s.isLoggedIn, isTrue);
      expect(s.productionAccessDenied, isTrue);
      expect(find.textContaining('已下架'), findsNothing);
      expect(find.textContaining('已取消'), findsNothing);
      expect(find.textContaining('私有内容已清空'), findsOneWidget);
      unavailable = false;
      await tester.tap(find.byKey(const ValueKey('read-denied-retry')));
      await nav.frames(tester);
      expect(s.productionAccessDenied, isFalse);
      expect(find.byType(ReadAccessDeniedPage), findsNothing);
      expect(find.text('当前待办：审阅并确认当前剧本'), findsOneWidget);
      expect(
          adapter.requests.where((r) =>
              r.method == 'POST' && r.path.startsWith('/api/v1/production/')),
          isEmpty);
      expect(tester.takeException(), isNull);
    });
  }

  for (final failed in [false, true]) {
    testWidgets('制作目录空结果与503互斥，失败=$failed 不产生业务写入', (tester) async {
      final adapter = productionAdapter(override: (r) {
        if (r.path == '/api/v1/production/projects') {
          return failed
              ? envelope({'code': 'SERVICE_UNAVAILABLE'},
                  status: 503, error: true)
              : envelope({'items': [], 'next_cursor': null});
        }
        return null;
      });
      final s = (await tester.runAsync(() => buyerSession(adapter)))!;
      await nav.openApp(tester, s, route: '/production');
      if (failed) {
        expect(find.byType(ReadFailureContent), findsOneWidget);
        expect(find.textContaining('重读不会重复提交业务'), findsOneWidget);
        expect(find.text('暂时没有参与项目'), findsNothing);
      } else {
        expect(find.text('暂时没有参与项目'), findsOneWidget);
        expect(find.textContaining('暂时无法读取'), findsNothing);
      }
      expect(
          adapter.requests.where((r) =>
              r.method == 'POST' && r.path.startsWith('/api/v1/production/')),
          isEmpty);
      expect(tester.takeException(), isNull);
    });
  }
  testWidgets('阶段数量只计当前版本确认，旧样片确认不计且可打开当前样片', (tester) async {
    final project = productionData('PROJECT', stage: 'SAMPLE');
    project['data']['current']['SCRIPT'] = productionFileId;
    project['data']
        ['accepted'] = {'SCRIPT': productionFileId, 'SAMPLE': otherVersionId};
    project['data']['revisions']['SCRIPT'] = 1;
    final adapter = productionAdapter(
        stage: 'SAMPLE',
        override: (r) =>
            r.path == '/api/v1/production/records/$productionProjectId'
                ? envelope(project)
                : null);
    final s = (await tester.runAsync(() => buyerSession(adapter)))!;
    await nav.openApp(tester, s,
        route: '/production/project?projectId=$productionProjectId');
    expect(find.text('当前待办：审阅并确认当前样片'), findsOneWidget);
    expect(find.text('已确认 1/4 个阶段'), findsOneWidget);
    expect(find.textContaining('45%'), findsNothing);
    await reveal(tester, find.text('查看当前样片'));
    await tester.tap(find.text('查看当前样片'));
    await nav.frames(tester);
    expect(
        adapter.requests.where(
            (r) => r.path == '/api/v1/production/records/$productionVersionId'),
        isNotEmpty);
    expect(tester.takeException(), isNull);
  });

  for (final status in [409, 503]) {
    testWidgets('重新读取私有剧本$status后清空旧内容与阅读确认', (tester) async {
      var unavailable = false;
      final adapter = productionAdapter(
          override: (r) => unavailable && r.path.endsWith('/content')
              ? envelope({
                  'code': status == 409
                      ? 'PRODUCTION_LICENSE_NOT_READY'
                      : 'SERVICE_UNAVAILABLE'
                }, status: status, error: true)
              : null);
      final s = (await tester.runAsync(() => buyerSession(adapter)))!;
      await nav.openApp(tester, s,
          route: '/production/version?versionId=$productionVersionId');
      await reveal(tester, find.widgetWithText(TextField, '确认说明'));
      await tester.enterText(find.widgetWithText(TextField, '确认说明'), '先前已读的内容');
      await reveal(tester,
          find.byKey(const ValueKey('production-check-script_reviewed')));
      expect(
          tester
              .widget<CheckboxListTile>(find
                  .byKey(const ValueKey('production-check-script_reviewed')))
              .onChanged,
          isNull);
      await reveal(tester, find.text('完整阅读'));
      await tester.tap(find.text('完整阅读'));
      await nav.frames(tester);
      await tester.tap(find.text('返回审阅'));
      await nav.frames(tester);
      final check =
          find.byKey(const ValueKey('production-check-script_reviewed'));
      await reveal(tester, check);
      await tester.tap(check);
      await nav.frames(tester);
      final confirm = find.widgetWithText(FilledButton, '确认这版剧本');
      await reveal(tester, confirm);
      expect(tester.widget<FilledButton>(confirm).onPressed, isNotNull);
      unavailable = true;
      await reveal(tester, find.text('完整阅读'));
      await tester.tap(find.text('完整阅读'));
      await nav.frames(tester);
      expect(find.text('本版内容已打开。请自行核对完整内容，再勾选验收项。'), findsNothing);
      expect(find.text(scriptBody), findsNothing);
      await reveal(tester, confirm);
      expect(tester.widget<FilledButton>(confirm).onPressed, isNull);
      expect(adapter.requests.where((r) => r.path == feedbackPath), isEmpty);
      expect(tester.takeException(), isNull);
    });
  }

  testWidgets('当前剧本完整阅读、说明与检查项齐备后才确认具体版本', (tester) async {
    final adapter = productionAdapter(),
        s = (await tester.runAsync(() => buyerSession(adapter)))!;
    await nav.openApp(tester, s,
        route: '/production/version?versionId=$productionVersionId');
    expect(find.text('确认剧本'), findsOneWidget);
    expect(find.byType(NavigationBar), findsNothing);
    final button = find.widgetWithText(FilledButton, '确认这版剧本');
    await reveal(tester, button);
    expect(tester.widget<FilledButton>(button).onPressed, isNull);
    await tester.enterText(
        find.widgetWithText(TextField, '确认说明'), '已阅读并确认本版剧本。');
    await reveal(
        tester, find.byKey(const ValueKey('production-check-script_reviewed')));
    expect(
        tester
            .widget<CheckboxListTile>(
                find.byKey(const ValueKey('production-check-script_reviewed')))
            .onChanged,
        isNull);
    await nav.frames(tester);
    expect(tester.widget<FilledButton>(button).onPressed, isNull);
    await reveal(tester, find.text('完整阅读'));
    await tester.tap(find.text('完整阅读'));
    await nav.frames(tester);
    expect(
        find.descendant(
            of: find.byType(Dialog), matching: find.text(scriptBody)),
        findsOneWidget);
    expect(find.text('完整剧本 · 第 2 版'), findsOneWidget);
    await tester.tap(find.text('返回审阅'));
    await nav.frames(tester);
    await reveal(tester, button);
    expect(tester.widget<FilledButton>(button).onPressed, isNull);
    final check =
        find.byKey(const ValueKey('production-check-script_reviewed'));
    await reveal(tester, check);
    await tester.tap(check);
    await nav.frames(tester);
    await reveal(tester, button);
    expect(tester.widget<FilledButton>(button).onPressed, isNotNull);
    await tester.tap(button);
    await nav.frames(tester);
    await tester.tap(find.text('确认办理'));
    await nav.frames(tester);
    expect(find.byType(ProductionProjectPage), findsOneWidget);
    expect(find.text('制作任务详情'), findsOneWidget);
    expect(adapter.requests.lastWhere((r) =>
        r.method == 'GET' &&
        r.path == '/api/v1/production/records/$productionProjectId'), isNotNull);
    final write = adapter.requests.where((r) => r.path == feedbackPath).single;
    expect(write.data, {
      'decision': 'ACCEPT',
      'note': '已阅读并确认本版剧本。',
      'checklist': {'script_reviewed': true}
    });
    expect(write.headers['If-Match'], '"3"');
    expect(tester.takeException(), isNull);
  });
  testWidgets('样片请求修改无需验收检查，绑定版本与额度可读并显示反馈历史', (tester) async {
    final adapter = productionAdapter(stage: 'SAMPLE'),
        s = (await tester.runAsync(() => buyerSession(adapter)))!;
    await nav.openApp(tester, s,
        route: '/production/feedback?versionId=$productionVersionId');
    expect(find.text('提交本版意见'), findsOneWidget);
    expect(find.text('样片 · 第 2 版'), findsWidgets);
    expect(adapter.requests.where((r) => r.method == 'GET' &&
        r.path == '/api/v1/production/records/$productionVersionId'), isNotEmpty);
    await reveal(tester, find.text('请求修改时无需勾选验收项。'));
    expect(find.text('请求修改时无需勾选验收项。'), findsOneWidget);
    expect(find.byType(CheckboxListTile), findsNothing);
    await reveal(tester, find.widgetWithText(TextField, '本版修改意见'));
    await tester.enterText(
        find.widgetWithText(TextField, '本版修改意见'), '请放慢结尾对白。');
    await nav.frames(tester);
    await reveal(tester, find.text('提交修改意见'));
    expect(
        tester
            .widget<FilledButton>(find.widgetWithText(FilledButton, '提交修改意见'))
            .onPressed,
        isNotNull);
    await tester.tap(find.text('提交修改意见'));
    await nav.frames(tester);
    await tester.tap(find.text('确认办理'));
    await nav.frames(tester);
    expect(adapter.requests.where((r) => r.path == feedbackPath).single.data,
        {'decision': 'REQUEST_CHANGES', 'note': '请放慢结尾对白。', 'checklist': null});
    expect(find.byType(ProductionProjectPage), findsOneWidget);
    final history = find.byKey(const ValueKey('production-history-$productionVersionId'));
    final heading = find.descendant(of: history, matching: find.text('样片 · 第 2 版'));
    await reveal(tester, heading);
    final body = find.descendant(of: history, matching: find.text('请放慢对白，保留当前配乐。'));
    expect(body, findsNothing);
    await tester.tap(heading.hitTestable());
    await nav.frames(tester);
    expect(body, findsOneWidget);
    expect(tester.takeException(), isNull);
  });
  testWidgets('503保留原意见并拦返回，恢复后清除旧警告且原key不变', (tester) async {
    var writes = 0;
    final adapter = productionAdapter(
        override: (r) => r.path == feedbackPath && ++writes == 1
            ? envelope({'code': 'SERVICE_UNAVAILABLE'},
                status: 503, error: true)
            : null);
    final s = (await tester.runAsync(() => buyerSession(adapter)))!;
    await tester.runAsync(() async {
      try {
        await ProductionApi(s).feedback(
            ProductionRecord.parse(productionData('VERSION')),
            ProductionRecord.parse(productionData('PROJECT')),
            'REQUEST_CHANGES',
            '原意见',
            null);
      } on AccountError {/* Expected unresolved write. */}
    });
    final first = adapter.requests.singleWhere(
        (r) => r.method == 'POST' && r.path == feedbackPath);
    final key = first.headers['Idempotency-Key'];
    expect(key, isNotEmpty);
    await nav.openApp(tester, s,
        route: '/production/feedback?versionId=$productionVersionId');
    expect(find.text('原意见结果待核实'), findsOneWidget);
    expect(find.text('原意见'), findsWidgets);
    await tester.tap(find.byType(BackButton));
    await quickFrames(tester);
    expect(find.text('操作结果尚未确认，请先恢复原请求核对。'), findsOneWidget);
    expect(find.byType(ProductionVersionPage), findsOneWidget);
    expect(s.productionPending, isNotEmpty);
    await tester.tap(find.text('恢复原请求核对'));
    await quickFrames(tester);
    await tester.tap(find.text('确认办理'));
    await quickFrames(tester);
    expect(s.productionPending, isEmpty);
    expect(find.text('操作结果尚未确认，请先恢复原请求核对。'), findsNothing);
    final relevant = adapter.requests.where((r) =>
        r.path == feedbackPath ||
        r.path == '/api/v1/production/records/$productionVersionId' ||
        r.path == '/api/v1/production/projects/$productionProjectId/records' ||
        r.path == '/api/v1/production/records/$productionProjectId').toList();
    final writesToOriginal = relevant.where((r) => r.method == 'POST').toList();
    expect(writesToOriginal, hasLength(2));
    final replay = writesToOriginal.last;
    expect(replay.headers['Idempotency-Key'], key);
    expect(replay.headers['If-Match'], first.headers['If-Match']);
    expect(replay.data, first.data);
    final rereads = relevant.sublist(relevant.indexOf(first) + 1,
        relevant.indexOf(replay));
    expect(rereads.any((r) => r.method == 'GET' &&
        r.path == '/api/v1/production/records/$productionVersionId'), isTrue);
    expect(rereads.any((r) => r.method == 'GET' &&
        r.path == '/api/v1/production/projects/$productionProjectId/records' &&
        r.queryParameters['kind'] == 'FEEDBACK'), isTrue);
    expect(relevant.skip(relevant.indexOf(replay) + 1).any((r) =>
        r.method == 'GET' &&
        r.path == '/api/v1/production/records/$productionProjectId'), isTrue);
    expect(find.text('制作任务详情'), findsOneWidget);
    expect(find.byType(ProductionProjectPage), findsOneWidget);
    expect(tester.takeException(), isNull);
  });
  testWidgets('412保留旧说明并读取新版本，明确重核后才能再次提交', (tester) async {
    var writes = 0;
    final adapter = productionAdapter(override: (r) {
      if (r.path == feedbackPath && ++writes == 1) {
        return envelope({'code': 'VERSION_CONFLICT'}, status: 412, error: true);
      }
      if (r.path == '/api/v1/production/records/$productionVersionId' &&
          writes > 0) {
        return envelope(productionData('VERSION', version: 4));
      }
      return null;
    });
    final s = (await tester.runAsync(() => buyerSession(adapter)))!;
    await nav.openApp(tester, s,
        route: '/production/feedback?versionId=$productionVersionId');
    await reveal(tester, find.widgetWithText(TextField, '本版修改意见'));
    await tester.enterText(find.widgetWithText(TextField, '本版修改意见'), '旧决定');
    await reveal(tester, find.text('提交修改意见'));
    await tester.tap(find.text('提交修改意见'));
    await nav.frames(tester);
    await tester.tap(find.text('确认办理'));
    await nav.frames(tester);
    expect(s.productionPending, isEmpty);
    expect(find.text('旧决定'), findsOneWidget);
    await reveal(tester, find.text('内容已更新，请重新查看当前版本，再填写并确认。本次旧决定不会自动重放。'));
    expect(find.text('内容已更新，请重新查看当前版本，再填写并确认。本次旧决定不会自动重放。'), findsOneWidget);
    await reveal(tester, find.text('提交修改意见'));
    expect(
        tester
            .widget<FilledButton>(find.widgetWithText(FilledButton, '提交修改意见'))
            .onPressed,
        isNull);
    await reveal(tester, find.widgetWithText(TextField, '本版修改意见'));
    await reveal(tester, find.text('我已核对最新版本，沿用本页说明'));
    await tester.tap(find.text('我已核对最新版本，沿用本页说明'));
    await tester.enterText(find.widgetWithText(TextField, '本版修改意见'), '新核对意见');
    await reveal(tester, find.text('提交修改意见'));
    await tester.tap(find.text('提交修改意见'));
    await nav.frames(tester);
    await tester.tap(find.text('确认办理'));
    await nav.frames(tester);
    expect(
        adapter.requests
            .where((r) => r.path == feedbackPath)
            .last
            .headers['If-Match'],
        '"4"');
    expect(
        adapter.requests.where((r) => r.path == feedbackPath).last.data['note'],
        '新核对意见');
    expect(tester.takeException(), isNull);
  });
  testWidgets('最终已验收仍需付清；已付清但旧版本确认失效同样不能下载', (tester) async {
    for (final scenario in [0, 1, 2]) {
      final adapter = productionAdapter(
              stage: 'FINAL', accepted: scenario != 1, paid: scenario != 0),
          s = (await tester.runAsync(() => buyerSession(adapter)))!;
      await tester.pumpWidget(const SizedBox.shrink());
      await nav.openApp(tester, s,
          route: '/production/work?projectId=$productionProjectId');
      expect(find.text('私人作品'), findsOneWidget);
      final button = find.widgetWithText(FilledButton, '下载当前原片');
      await reveal(tester, button);
      expect(tester.widget<FilledButton>(button).onPressed,
          scenario == 2 ? isNotNull : isNull);
      expect(adapter.requests.any((r) => r.path.endsWith('/content')), false);
      expect(find.text('示例成片预览'), findsNothing);
      expect(tester.takeException(), isNull);
    }
  });
  testWidgets('全额权益订单已验收后可取原片，仍不伪称现金收款', (tester) async {
    final order = tradeData('ORDER', status: 'REWARD_FUNDED');
    order['data']['quote'] = covered();
    order['data']['contract']['commitments']['quote'] = order['data']['quote'];
    final adapter = productionAdapter(
        stage: 'FINAL',
        accepted: true,
        override: (r) => r.path == '/api/v1/trade/records/$orderId'
            ? envelope(order)
            : null);
    final session = (await tester.runAsync(() => buyerSession(adapter)))!;
    await nav.openApp(tester, session,
        route: '/production/work?projectId=$productionProjectId');
    final button = find.widgetWithText(FilledButton, '下载当前原片');
    await reveal(tester, button);
    expect(tester.widget<FilledButton>(button).onPressed, isNotNull);
    expect(order['data']['financial']['received_minor'], 0);
    expect(adapter.requests.any((r) => r.path.endsWith('/content')), isFalse);
    expect(tester.takeException(), isNull);
  });
  testWidgets('退出账号立即清理已读取的私有剧本和意见表单', (tester) async {
    final adapter = productionAdapter(),
        s = (await tester.runAsync(() => buyerSession(adapter)))!;
    await nav.openApp(tester, s,
        route: '/production/version?versionId=$productionVersionId');
    final read = find.text('完整阅读');
    await reveal(tester, read);
    await tester.tap(read.hitTestable());
    await nav.frames(tester);
    await tester.tap(find.text('返回审阅').hitTestable());
    await nav.frames(tester);
    expect(find.text(scriptBody), findsOneWidget);
    final opinion = find.byWidgetPredicate((widget) =>
        widget is TextField && widget.decoration?.labelText == '本版修改意见');
    await reveal(tester, opinion);
    await tester.enterText(opinion, '只在旧身份的草稿');
    expect(find.text('只在旧身份的草稿'), findsOneWidget);
    await tester.runAsync(() => s.logout());
    await nav.frames(tester);
    expect(find.text(scriptBody), findsNothing);
    expect(find.text('只在旧身份的草稿'), findsNothing);
    expect(find.text('先确认办事身份'), findsOneWidget);
    expect(find.byType(TextField), findsNothing);
    expect(tester.takeException(), isNull);
  });
  testWidgets('完整阅读弹窗打开期间切换身份也立即隐藏私有正文', (tester) async {
    final adapter = productionAdapter(),
        s = (await tester.runAsync(() => buyerSession(adapter)))!;
    await nav.openApp(tester, s,
        route: '/production/version?versionId=$productionVersionId');
    final read = find.text('完整阅读');
    await reveal(tester, read);
    await tester.tap(read.hitTestable());
    await nav.frames(tester);
    expect(
        find.descendant(
            of: find.byType(Dialog), matching: find.text(scriptBody)),
        findsOneWidget);
    s.select(identity(orgId));
    await nav.frames(tester);
    expect(
        find.descendant(
            of: find.byType(Dialog), matching: find.text(scriptBody)),
        findsNothing);
    expect(find.text('当前身份已变化，私有内容已清空。'), findsOneWidget);
    await tester.tap(find.text('返回审阅').hitTestable());
    await nav.frames(tester);
    expect(find.text(scriptBody), findsNothing);
    expect(adapter.requests.where((r) =>
        r.method == 'POST' && r.path == feedbackPath), isEmpty);
    expect(tester.takeException(), isNull);
  });
  testWidgets('订单展示真实当前阶段，只有全部制作明细当前样片已确认才衔接付款', (tester) async {
    final adapter = productionAdapter(stage: 'SAMPLE', accepted: true, selfOperated: true),
        s = (await tester.runAsync(() => buyerSession(adapter)))!;
    await nav.openApp(tester, s, route: '/trade/record?recordId=$orderId');
    expect(find.text('查看当前样片'), findsOneWidget);
    expect(find.text('当前版本已确认'), findsOneWidget);
    await reveal(tester, find.text('建立验收节点付款记录'));
    expect(
        tester
            .widget<FilledButton>(
                find.widgetWithText(FilledButton, '建立验收节点付款记录'))
            .onPressed,
        isNotNull);
    await reveal(tester, find.text('查看当前样片'));
    await tester.tap(find.text('查看当前样片'));
    await nav.frames(tester);
    expect(find.text('审阅样片'), findsOneWidget);
    await reveal(tester, find.text('本版已确认。停止重复确认，请回订单查看原付款节点。'));
    expect(find.text('本版已确认。停止重复确认，请回订单查看原付款节点。'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });
  testWidgets('我的制作和许可通过独立入口办理，子页返回保持五栏目与无假作品元数据', (tester) async {
    final adapter =
            productionAdapter(stage: 'FINAL', accepted: true, paid: true),
        s = (await tester.runAsync(() => buyerSession(adapter)))!;
    await nav.openApp(tester, s, route: '/my');
    expect(find.byType(NavigationBar), findsOneWidget);
    await reveal(tester, find.text('订单与作品'));
    await tester.tap(find.text('订单与作品'));
    await nav.frames(tester);
    await reveal(tester, find.text('我的交付作品'));
    await tester.tap(find.text('我的交付作品'));
    await nav.frames(tester);
    expect(find.text('我的交付作品'), findsOneWidget);
    expect(find.text('最终版本已验收'), findsOneWidget);
    expect(find.text('约定款项已付清'), findsOneWidget);
    expect(find.byType(NavigationBar), findsNothing);
    expect(find.text('创建时间'), findsNothing);
    expect(find.text('时长'), findsNothing);
    await tester.tap(find.byType(BackButton));
    await nav.frames(tester);
    expect(find.byType(NavigationBar), findsOneWidget);
    final group = find.widgetWithText(ExpansionTile, '订单与作品');
    final license = find.descendant(of: group, matching: find.text('我的许可办理'));
    if (license.evaluate().isEmpty) {
      await reveal(tester, group);
      await tester.tap(find.text('订单与作品').hitTestable());
      await nav.frames(tester);
    }
    await reveal(tester, license);
    await tester.tap(license.hitTestable());
    await nav.frames(tester);
    expect(find.byType(LicenseRecordsPage), findsOneWidget);
    expect(find.byType(NavigationBar), findsNothing);
    await tester.tap(find.byType(BackButton).hitTestable());
    await nav.frames(tester);
    expect(find.byType(NavigationBar), findsOneWidget);
    expect(tester.takeException(), isNull);
  });
}
