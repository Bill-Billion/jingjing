import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:jingjingshangri_app/stock/v5_support.dart';
import 'package:jingjingshangri_app/auditions/auditions_api.dart';
import '../account/fake_account_api.dart';
import '../stock/v5_test_host.dart';
import '../trade/trade_api_test.dart' show buyerSession;

void main() {
  testWidgets('同日时段直接选择时间，取消保留原输入；更换档期清除旧时间', (t) async {
    final a = FakeAccountAdapter();
    final s = (await t.runAsync(() => buyerSession(a)))!;
    final api = AuditionsApi(s);
    final start = DateTime(2099, 1, 2, 13), end = DateTime(2099, 1, 2, 17);
    await host(
        t,
        s,
        Scaffold(
            body: V5Form(
          api: api,
          title: '预约',
          action: '提交预约',
          suffix: '/bookings',
          fields: const [
            V5Field('slot', '可选时段',
                choices: {'a': '13:00—17:00', 'b': '另一个档期'}),
            V5Field('starts_at', '开始时间', type: 'datetime'),
            V5Field('ends_at', '结束时间', type: 'datetime'),
          ],
          resetOnChange: const {
            'slot': ['starts_at', 'ends_at']
          },
          dateBounds: (f, v) => v['slot'] == null ? null : (start, end),
          initial: {
            'slot': 'a',
            'starts_at': '2099-01-02 14:00',
            'ends_at': '2099-01-02 15:00'
          },
          buildBody: (v) => v,
          parse: (_) {},
        )));
    final field = find.widgetWithText(TextFormField, '开始时间');
    await t.tap(field);
    await frames(t);
    expect(find.byType(DatePickerDialog), findsNothing);
    expect(find.byType(TimePickerDialog), findsOneWidget);
    await t.tap(find.text('返回'));
    await frames(t);
    expect(t.widget<TextFormField>(field).controller!.text, '2099-01-02 14:00');
    await t.tap(find.byType(DropdownButtonFormField<String>));
    await frames(t);
    await t.tap(find.text('另一个档期').last);
    await frames(t);
    expect(t.widget<TextFormField>(field).controller!.text, isEmpty);
    expect(
        a.requests
            .where((r) => r.method == 'POST' && r.path.endsWith('/bookings')),
        isEmpty);
  });
}
