import 'package:flutter_test/flutter_test.dart';
import 'package:jingjingshangri_app/artists/artists_forms.dart';
import '../account/fake_account_api.dart';
import '../stock/v5_test_host.dart';
import 'artists_fixtures.dart';

void main() {
  testWidgets('已选数字人只使用其有效形象授权，声音不继承脸部授权', (t) async {
    final consent = artistRecord();
    consent['data']['features'] = ['FACE'];
    final a = artistAdapter(override: (r) {
      if (r.path == '$artistRoot/people/$personKey/records' &&
          r.queryParameters['kind'] == 'CONSENT') {
        return envelope({
          'items': [consent],
          'next_cursor': null
        });
      }
      return null;
    });
    final s = (await t.runAsync(() => artistSession(a)))!;
    await host(
        t,
        s,
        const ArtistFormPage(
            mode: 'VARIANT', personId: personKey, avatarId: avatarKey));
    expect(find.text('本人的测试数字人'), findsOneWidget);
    await reveal(t, find.text('已选 · 本人私人存档'));
    expect(find.text('已选 · 本人私人存档'), findsOneWidget);
    await t.tap(find.text('已选 · 本人私人存档'));
    await frames(t);
    expect(find.text('本人 · 本人测试艺人'), findsOneWidget);
    await reveal(t, find.text('声音版本'));
    await t.tap(find.text('声音版本'));
    await frames(t);
    await reveal(t, find.text('暂无声音授权'));
    expect(find.text('办理本人同意'), findsOneWidget);
    expect(find.text('已选 · 本人私人存档'), findsNothing);
    expect(
        a.requests
            .where((r) => r.method == 'POST' && r.path.endsWith('/variants')),
        isEmpty);
    expect(t.takeException(), isNull);
  });
}
