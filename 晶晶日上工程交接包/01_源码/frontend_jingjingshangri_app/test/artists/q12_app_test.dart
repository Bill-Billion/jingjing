import 'dart:async';

import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:jingjingshangri_app/artists/artists_forms.dart';

import '../account/fake_account_api.dart';
import '../customization/customization_fixtures.dart' as story;
import '../customization/customization_page_test.dart' as editor;
import 'artists_fixtures.dart';
import 'artists_widgets_test.dart' as artist;

void main() {
  const create = ArtistFormPage(mode: 'AVATAR', personId: personKey);
  final submit = find.byKey(const ValueKey('artist-submit'));

  testWidgets('Q1-18 确认显示最终名称，取消不写入，重复确认只建一份', (t) async {
    final answer = Completer<ResponseBody>();
    final a = artistAdapter(
        override: (r) => r.method == 'POST' && r.path.endsWith('/avatars')
            ? answer.future
            : null);
    final session = (await t.runAsync(() => artistSession(a)))!;
    await artist.host(t, session, create);
    await artist.input(t, 'name', '最初的名字');
    await artist.press(t, submit);
    Finder inside(String text) => find.descendant(
        of: find.byType(AlertDialog), matching: find.text(text));
    expect(inside('最初的名字'), findsOneWidget);
    await artist.press(t, find.text('返回核对'));
    final writes = a.requests
        .where((r) => r.method == 'POST' && r.path.endsWith('/avatars'));
    expect(writes, isEmpty);
    await artist.input(t, 'name', '改名后的档案');
    await artist.press(t, submit);
    expect(inside('改名后的档案'), findsOneWidget);
    expect(inside('最初的名字'), findsNothing);
    final yes = find.text('确认办理');
    await t.ensureVisible(yes);
    await t.pumpAndSettle();
    await t.tap(yes);
    await t.pump();
    await t.pump(const Duration(milliseconds: 500));
    expect(writes.single.data['display_name'], '改名后的档案');
    expect(t.widget<FilledButton>(submit).onPressed, isNull);
    await t.tap(submit);
    answer.complete(envelope({...avatarData(), 'display_name': '改名后的档案'}));
    await t.pumpAndSettle();
    expect(writes, hasLength(1));
    expect(find.text('真实结果页入口'), findsOneWidget);
    expect(t.takeException(), isNull);
  });

  testWidgets('Q1-18 建档明确失败时不离开，不伪造成功或丢失输入', (t) async {
    final a = artistAdapter(
        override: (r) => r.method == 'POST' && r.path.endsWith('/avatars')
            ? envelope({'code': 'INVALID_INPUT'}, status: 400, error: true)
            : null);
    final session = (await t.runAsync(() => artistSession(a)))!;
    await artist.host(t, session, create);
    await artist.input(t, 'name', '保留名称');
    await artist.press(t, submit);
    await artist.press(t, find.text('确认办理'));
    expect(find.text('真实结果页入口'), findsNothing);
    expect(find.text('保留名称'), findsOneWidget);
    expect(t.widget<FilledButton>(submit).onPressed, isNotNull);
    expect(t.takeException(), isNull);
  });

  testWidgets('品类读取失败可原地恢复，不展示未发布或重试写入', (t) async {
    const path = '/api/v1/customization-categories';
    var reads = 0;
    late FakeAccountAdapter a;
    a = FakeAccountAdapter(handler: (r) {
      if (r.path != path) return a.defaultReply(r);
      expect(r.method, 'GET');
      if (++reads == 1) {
        return envelope({'code': 'SERVICE_UNAVAILABLE'},
            status: 503, error: true);
      }
      return envelope({
        'items': [story.category()]
      });
    });
    final session = (await t.runAsync(() => story.storySession(a)))!;
    await editor.host(t, session, create: true);
    expect(find.text('未能加载故事品类'), findsOneWidget);
    expect(find.text('暂未发布可用故事表单'), findsNothing);
    expect(find.text('重试原操作'), findsNothing);
    await t.tap(find.text('重新读取品类'));
    await t.pumpAndSettle();
    expect(reads, 2);
    expect(find.text('未能加载故事品类'), findsNothing);
    expect(find.byKey(const ValueKey('customization-category-FAMILY')),
        findsOneWidget);
    expect(
        a.requests.where((r) =>
            r.path.startsWith('/api/v1/customization') && r.method != 'GET'),
        isEmpty);
  });

  testWidgets('Q1-07/19 小屏大字下选品类定位首题，校验和放弃切换不写入', (t) async {
    late FakeAccountAdapter a;
    a = FakeAccountAdapter(
        handler: (r) => r.path == '/api/v1/customization-categories'
            ? envelope({
                'items': [story.category(), story.category(second: true)]
              })
            : a.defaultReply(r));
    final session = (await t.runAsync(() => story.storySession(a)))!;
    t.platformDispatcher.textScaleFactorTestValue = 1.5;
    addTearDown(t.platformDispatcher.clearTextScaleFactorTestValue);
    await editor.host(t, session, create: true);
    t.view.physicalSize = const Size(360, 720);
    await t.pumpAndSettle();
    await editor.tapKey(t, 'customization-category-FAMILY');
    final question = find.byKey(const ValueKey('story-field-story'));
    expect(question.hitTestable(), findsOneWidget);
    await editor.tapKey(t, 'story-submit');
    expect(find.textContaining('这一项尚未填写'), findsWidgets);
    expect(question.hitTestable(), findsOneWidget);
    await t.enterText(question, '只属于第一份故事');
    t.view.viewInsets = const FakeViewPadding(bottom: 260);
    addTearDown(t.view.resetViewInsets);
    await t.pumpAndSettle();
    expect(t.takeException(), isNull);
    t.view.resetViewInsets();
    await t.pumpAndSettle();
    await editor.tapKey(t, 'customization-category-LIFE');
    await t.tap(find.text('返回继续填写'));
    await t.pumpAndSettle();
    expect(find.text('只属于第一份故事'), findsOneWidget);
    await editor.tapKey(t, 'customization-category-LIFE');
    await t.tap(find.text('确认'));
    await t.pumpAndSettle();
    expect(find.text('只属于第一份故事'), findsNothing);
    expect(find.byKey(const ValueKey('story-field-moment')).hitTestable(),
        findsOneWidget);
    expect(
        a.requests.where(
            (r) => r.path.contains('customization') && r.method != 'GET'),
        isEmpty);
    expect(t.takeException(), isNull);
  });
}
