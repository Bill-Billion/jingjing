import 'dart:async';
import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';

import 'trade_models.dart';

const _channel = MethodChannel('jingjing/trade/alipay_sandbox');
const _sandboxBuild = bool.fromEnvironment('ALIPAY_APP_SANDBOX');
const _clientOnlyBuild = bool.fromEnvironment('CLIENT_TEST_ONLY');

bool get alipaySandboxEnabled =>
    kDebugMode &&
    !kIsWeb &&
    defaultTargetPlatform == TargetPlatform.android &&
    _sandboxBuild &&
    !_clientOnlyBuild;

// The compile-only APK and a redirected API must never offer checkout.
bool sandboxBackend(String endpoint) {
  const configured = String.fromEnvironment('JX_ACCOUNT_API_URL');
  final uri = Uri.tryParse(endpoint);
  return alipaySandboxEnabled &&
      configured == endpoint &&
      uri != null &&
      uri.scheme == 'https' &&
      uri.host.isNotEmpty &&
      !uri.host.endsWith('.invalid') &&
      uri.userInfo.isEmpty &&
      !uri.hasQuery &&
      !uri.hasFragment &&
      (uri.path.isEmpty || uri.path == '/');
}

bool sandboxStockOrder(String endpoint, Map quote, String? merchant) {
  final sale = quote['commerce'];
  return sandboxBackend(endpoint) &&
      merchant != null && merchant.isNotEmpty &&
      quote['channel'] == 'ALIPAY' &&
      quote['stock_video'] is Map &&
      sale is Map &&
      sale['simulation'] == true &&
      sale['mode'] == 'SELF_OPERATED' &&
      sale['funding'] == 'DIRECT' &&
      sale['payee_party_id'] == merchant &&
      sale['responsible_party_id'] == merchant;
}

/// Validates the identifiers and amount of a fresh server-created order.
/// The SDK never decides whether an order was paid.
String? alipaySandboxPayload(TradeRecord payment, String buyer, DateTime now) {
  final data = payment.data;
  final appId = data['app_id'];
  final merchant = data['merchant_id'];
  final expiry = DateTime.tryParse('${data['expires_at']}');
  final checkout = data['checkout'];
  if (payment.kind != 'PAYMENT' ||
      payment.status != 'PENDING' ||
      !payment.isBuyer(buyer) ||
      payment.orderId == null ||
      data['provider'] != 'ALIPAY' ||
      data['environment'] != 'SANDBOX' ||
      data['currency'] != 'CNY' ||
      data['installment_key'] != 'stock' ||
      payment.amount <= 0 ||
      data['transaction_id'] != null ||
      data['proof'] != null ||
      appId is! String || appId.isEmpty || appId == 'SIMULATED_ONLY' ||
      merchant is! String || merchant.isEmpty || merchant == 'SIMULATED_ONLY' ||
      expiry == null || !expiry.isAfter(now) ||
      checkout is! Map || checkout['kind'] != 'ALIPAY_APP') {
    return null;
  }
  final payload = checkout['order_string'];
  if (payload is! String || payload.isEmpty || payload.length > 16384) {
    return null;
  }
  try {
    final params = Uri.splitQueryString(payload);
    final biz = jsonDecode(params['biz_content'] ?? '');
    if (params['app_id'] != appId ||
        params['method'] != 'alipay.trade.app.pay' ||
        (params['sign']?.isEmpty ?? true) ||
        biz is! Map ||
        params['sign_type'] != 'RSA2' ||
        biz['seller_id'] != merchant ||
        biz['out_trade_no'] != payment.id ||
        biz['product_code'] != 'QUICK_MSECURITY_PAY') {
      return null;
    }
    final yuan = RegExp(r'^([0-9]{1,12})(?:\.([0-9]{1,2}))?$')
        .firstMatch('${biz['total_amount']}');
    if (yuan == null ||
        int.parse(yuan.group(1)!) * 100 +
            int.parse((yuan.group(2) ?? '').padRight(2, '0')) != payment.amount) {
      return null;
    }
  } on FormatException {
    return null;
  } on ArgumentError {
    return null;
  }
  return payload;
}

Future<void> launchAlipaySandbox(String payload) async {
  if (!alipaySandboxEnabled) return;
  try {
    await _channel.invokeMethod<bool>('pay', {'order_string': payload})
        .timeout(const Duration(minutes: 3));
  } on PlatformException {
    // Unknown outcome; caller reconciles the original record.
  } on MissingPluginException {
    // Builds without the native sandbox adapter never launch a payment.
  } on TimeoutException {
    // Do not relaunch on timeout.
  }
}

Future<bool> alipaySandboxAvailable() async {
  if (!alipaySandboxEnabled) return false;
  try {
    return await _channel.invokeMethod<bool>('isAvailable') == true;
  } on PlatformException {
    return false;
  } on MissingPluginException {
    return false;
  }
}
