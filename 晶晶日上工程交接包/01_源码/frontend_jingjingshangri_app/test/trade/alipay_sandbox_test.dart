import 'dart:convert';
import 'package:flutter/foundation.dart';

import 'package:flutter_test/flutter_test.dart';
import 'package:jingjingshangri_app/trade/alipay_sandbox.dart';
import 'package:jingjingshangri_app/trade/trade_models.dart';

const buyer = '11111111-1111-4111-8111-111111111111';
const merchant = '22222222-2222-4222-8222-222222222222';
const order = '33333333-3333-4333-8333-333333333333';
const payment = '44444444-4444-4444-8444-444444444444';
final now = DateTime.utc(2026, 12, 20);

String checkout(String reference, {String amount = '1.00'}) =>
    Uri(queryParameters: {
      'app_id': 'synthetic-sandbox-app',
      'method': 'alipay.trade.app.pay',
      'sign': 'fixture-only',
      'sign_type': 'RSA2',
      'biz_content': jsonEncode({
        'seller_id': 'synthetic-sandbox-seller',
        'out_trade_no': reference,
        'total_amount': amount,
        'product_code': 'QUICK_MSECURITY_PAY',
      }),
    }).query;

TradeRecord record({Map<String, dynamic> overrides = const {},
    String status = 'PENDING'}) {
  return TradeRecord.parse({
    'id': payment, 'kind': 'PAYMENT', 'buyer_party_id': buyer,
    'merchant_party_id': merchant, 'parent_id': null, 'order_id': order,
    'created_by': null, 'object_version': 1, 'current_status': status,
    'content_sha256': List.filled(64, 'a').join(),
    'data': <String, dynamic>{
      'currency': 'CNY', 'provider': 'ALIPAY', 'environment': 'SANDBOX',
      'app_id': 'synthetic-sandbox-app', 'merchant_id': 'synthetic-sandbox-seller',
      'amount_minor': 100, 'installment_key': 'stock', 'title': '合成样片',
      'expires_at': now.add(const Duration(minutes: 5)).toIso8601String(),
      'allocations': [{'line_id': 'stock', 'amount_minor': 100}],
      'checkout': {'kind': 'ALIPAY_APP', 'order_string': checkout(payment)},
      ...overrides,
    },
  }, buyer);
}

void main() {
  test('controlled checkout requires production identity, amount and exact HTTPS notification', () {
    expect(alipayTrialEnabled, isFalse);
    const config = (appId:'synthetic-sandbox-app', sellerPid:'synthetic-sandbox-seller',
        origin:'https://controlled.example.test');
    final fields = Uri.splitQueryString(checkout(payment));
    fields['notify_url'] = '${config.origin}/api/v1/trade/notifications/alipay';
    String? checked(String payload) => validatedAlipayPayload(record(overrides:{
      'environment':'PRODUCTION','checkout':{'kind':'ALIPAY_APP','order_string':payload},
    }),buyer,now,trial:config);
    final valid = Uri(queryParameters:fields).query;
    expect(checked(valid), valid);
    expect(checked('$valid&app_id=other'), isNull);
    expect(checked(valid.replaceAll('controlled','elsewhere')),isNull);
    expect(checked(checkout(payment)),isNull);
    expect(checked(valid.replaceAll('1.00','1.01')),isNull);
    expect(checked(valid.replaceAll('synthetic-sandbox-seller','other')),isNull);
    expect(validatedAlipayPayload(record(),buyer,now,trial:config),isNull);
    expect(validTrialOrigin('http://controlled.example.test'), isFalse);
  });

  test('only the configured debug sandbox admits direct self-operated stock', () {
    const url = 'https://pr50.example.test';
    final sale = {'mode':'SELF_OPERATED','simulation':true,'funding':'DIRECT',
      'payee_party_id':merchant,'responsible_party_id':merchant};
    final quote = {'commerce':sale,'stock_video':{},'channel':'ALIPAY'};
    debugDefaultTargetPlatformOverride = TargetPlatform.android;
    try {
      expect(alipayStockOrder(url,quote, merchant),
          const bool.fromEnvironment('ALIPAY_APP_SANDBOX') &&
          !const bool.fromEnvironment('CLIENT_TEST_ONLY') &&
          const String.fromEnvironment('JX_ACCOUNT_API_URL') == url);
      expect(alipayStockOrder('https://other.test',quote,merchant),isFalse);
      expect(alipayStockOrder(url,quote,buyer),isFalse);
      expect(alipayStockOrder(url,{...quote,'channel':'CUSTODY'},merchant),isFalse);
      expect(alipayStockOrder(url,{...quote,'stock_video':null},merchant),isFalse);
      expect(alipayStockOrder(url,{...quote,'commerce':{...sale,'simulation':false}},merchant),isFalse);
    } finally {
      debugDefaultTargetPlatformOverride = null;
    }
  });

  test('only opens the correct active buyer, reference and amount', () {
    expect(alipaySandboxPayload(record(), buyer, now), checkout(payment));
    expect(alipaySandboxPayload(record(), merchant, now), isNull);
    for (final invalid in [checkout(order), checkout(payment, amount: '0.99')]) {
      expect(alipaySandboxPayload(record(overrides: {'checkout': {
        'kind': 'ALIPAY_APP', 'order_string': invalid,
      }}), buyer, now), isNull);
    }
  });

  test('rejects production, mock, expired and non-pending payments', () {
    for (final overrides in <Map<String, dynamic>>[
      {'environment': 'PRODUCTION'},
      {'app_id': 'SIMULATED_ONLY'},
      {'merchant_id': 'SIMULATED_ONLY'},
      {'merchant_id': 'another-seller'},
      {'provider': 'APPLE'},
      {'expires_at': now.toIso8601String()},
      {'checkout': null},
      {'transaction_id': 'already-returned'},
    ]) {
      expect(alipaySandboxPayload(record(overrides: overrides), buyer, now), isNull);
    }
    expect(alipaySandboxPayload(record(status: 'UNKNOWN'), buyer, now), isNull);
    expect(alipaySandboxPayload(record(status: 'CLOSED'), buyer, now), isNull);
  });
}
