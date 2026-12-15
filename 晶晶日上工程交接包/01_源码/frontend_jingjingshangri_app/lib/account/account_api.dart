import 'dart:async';
import 'trade_recovery.dart';
import 'dart:convert';
import 'dart:math';
import 'dart:typed_data';
import 'package:crypto/crypto.dart';
import 'package:dio/dio.dart';

const auditionDistanceSearchPath = '/api/v1/discovery/auditions/distance';
const youthCatalogueNotice = '当前账号暂不能浏览此公开目录。可在监护管理中核对关系和适龄内容。';

bool isYouthCatalogueDenial(AccountError error) =>
    error.status == 403 &&
    const {
      'MINOR_OPERATION_RESTRICTED',
      'MINOR_CONTENT_POOL_NOT_ENABLED',
      'GUARDIAN_LINK_NOT_ACTIVE',
      'GUARDIAN_USAGE_SESSION_REQUIRED',
      'GUARDIAN_DISABLED',
      'MINOR_NIGHT_RESTRICTED',
      'UNDER_14_PROCESSING_DISABLED',
    }.contains(error.code);

typedef ConsumerTransport = Future<Map<String, dynamic>> Function(
    String method, String path,
    {Map<String, dynamic>? body, Map<String, dynamic>? query, String? key});
typedef ConsumptionGuard = Future<Map<String, dynamic>> Function(
    String path,
    Map<String, dynamic>? body,
    String key,
    String? party,
    Future<Map<String, dynamic>> Function() send,
    ConsumerTransport transport);

// Only these commands have account/party-scoped historical receipt endpoints.
const originalOperationKinds = <String, List<String>>{
  '/api/v1/notices/submissions': ['notices', 'SUBMIT', 'SUBMISSION'],
  '/api/v1/engagement/candidates': ['engagement', 'NOMINATE', 'CANDIDATE'],
  '/api/v1/engagement/votes': ['engagement', 'VOTE', 'VOTE'],
  '/api/v1/engagement/appeals': ['engagement', 'APPEAL', 'APPEAL'],
};
String originalOperationDigest(Map<String, dynamic> input) {
  Object? sorted(Object? value) {
    if (value is Map) {
      final keys = value.keys.cast<String>().toList()..sort();
      return {for (final key in keys) key: sorted(value[key])};
    }
    if (value is List) return value.map(sorted).toList();
    return value;
  }

  return sha256.convert(utf8.encode(jsonEncode(sorted(input)))).toString();
}

const additionalBusinessPrefixes = [
  '/api/v1/guardians/',
  '/api/v1/infringement/',
  '/api/v1/stock/',
  '/api/v1/notices/',
  '/api/v1/auditions/',
  '/api/v1/wallet/',
  '/api/v1/engagement/',
  '/api/v1/cocreation/',
  '/api/v1/redemption/',
  '/api/v1/privacy/',
  '/api/v1/media/',
  '/api/v1/directory/',
  '/api/v1/discovery/',
  '/api/v1/me/collections/',
  '/api/v1/me/business/',
  '/api/v1/support/',
  '/api/v1/invoices/',
];

final _phase3Path = RegExp(
    r'^/api/v1/(?:artists/(?:people/[a-f0-9-]{36}/avatars/[a-f0-9-]{36}/(?:foundation|portraits(?:/supplements|/resume)?|card-imports)|phase3/.+)|production/projects/[a-f0-9-]{36}/(?:handover(?:/.*)?|assignee-options)|media/transfers(?:/.*)?)$');

bool phase3RequestPath(String path) => _phase3Path.hasMatch(path);

bool _privateRequestPath(String path) => [
      '/api/v1/customization-requests',
      '/api/v1/artists/',
      '/api/v1/supply/',
      '/api/v1/licensing/',
      '/api/v1/trade/',
      '/api/v1/gigs/',
      '/api/v1/production/',
      '/api/v1/projects/',
      '/api/v1/finance/',
      '/api/v1/operations/',
      ...additionalBusinessPrefixes,
    ].any(path.startsWith);

/// The account API deliberately has no connection to legacy JWT or demo data.
class AccountApi {
  AccountApi(
      {Dio? dio,
      String? baseUrl,
      bool persistTrade = false,
      TradeRecoveryStore? recoveryStore})
      : _tradeRecovery = recoveryStore ??
            (persistTrade
                ? TradeRecoveryStore(dio?.options.baseUrl ??
                    baseUrl ??
                    const String.fromEnvironment('JX_ACCOUNT_API_URL'))
                : null),
        _dio = dio ??
            Dio(BaseOptions(
              baseUrl:
                  baseUrl ?? const String.fromEnvironment('JX_ACCOUNT_API_URL'),
              connectTimeout: const Duration(seconds: 10),
              receiveTimeout: const Duration(seconds: 20),
              followRedirects: false,
              validateStatus: (_) => true,
            ));

  final Dio _dio;
  final TradeRecoveryStore? _tradeRecovery;
  Future<void> prepareTradeRecovery(String account) async {
    if (_tradeRecovery != null) await _tradeRecovery.retainAccount(account);
  }

  Future<void> clearTradeRecovery() async {
    if (_tradeRecovery != null) await _tradeRecovery.clear();
  }

  ConsumptionGuard? consumptionGuard;
  int _supplyEpoch = 0;
  int _accountEpoch = 0;
  void clearAccountOperations() {
    _accountEpoch++;
    bool phone(String key) =>
        (jsonDecode(key) as List)[3]
            .toString()
            .startsWith('/api/v1/me/phone-changes') ||
        (jsonDecode(key) as List)[3]
            .toString()
            .startsWith('/api/v1/privacy/usage');
    _keys.removeWhere((key, _) => phone(key));
    _pending.removeWhere((key, _) => phone(key));
    _running.removeWhere((key, _) => phone(key));
  }

  void clearSupplyOperations() {
    _supplyEpoch++;
    bool supply(String key) =>
        _privateRequestPath((jsonDecode(key) as List)[3].toString()) &&
        !(jsonDecode(key) as List)[3]
            .toString()
            .startsWith('/api/v1/privacy/usage');
    _keys.removeWhere((key, _) => supply(key));
    _pending.removeWhere((key, _) => supply(key));
    _running.removeWhere((key, _) => supply(key));
  }

  final _keys = <String, String>{};
  final _pending = <String, Map<String, dynamic>>{};
  String _scope(String method, String path, String? token, String? party) =>
      jsonEncode([token, party, method, path]);
  Map<String, dynamic>? pending(String method, String path,
          {String? token, String? party}) =>
      _pending[_scope(method, path, token, party)];
  List<Map<String, dynamic>> pendingForPrefix(String prefix,
          {String? token, String? party}) =>
      [
        for (final entry in _pending.entries)
          if ((jsonDecode(entry.key) as List)[0] == token &&
              (jsonDecode(entry.key) as List)[1] == party &&
              (jsonDecode(entry.key) as List)[3].toString().startsWith(prefix))
            {...entry.value, 'path': (jsonDecode(entry.key) as List)[3]}
      ];
  List<Map<String, dynamic>> tradePending({String? token, String? party}) => [
        for (final entry in _pending.entries)
          if ((jsonDecode(entry.key) as List)[0] == token &&
              (jsonDecode(entry.key) as List)[1] == party &&
              (jsonDecode(entry.key) as List)[3]
                  .toString()
                  .startsWith('/api/v1/trade/'))
            {...entry.value, 'path': (jsonDecode(entry.key) as List)[3]}
      ];
  List<Map<String, dynamic>> gigsPending({String? token, String? party}) => [
        for (final entry in _pending.entries)
          if ((jsonDecode(entry.key) as List)[0] == token &&
              (jsonDecode(entry.key) as List)[1] == party &&
              (jsonDecode(entry.key) as List)[3]
                  .toString()
                  .startsWith('/api/v1/gigs/'))
            {...entry.value, 'path': (jsonDecode(entry.key) as List)[3]}
      ];
  void discardPending(String method, String path,
      {String? token, String? party}) {
    final scope = _scope(method, path, token, party);
    final pending = _pending.remove(scope);
    if (pending != null) _keys.remove(pending['fingerprint']);
  }

  final _running = <String, Future<Map<String, dynamic>>>{};
  List<Map<String, dynamic>> productionPending(
          {String? token, String? party}) =>
      [
        for (final entry in _pending.entries)
          if ((jsonDecode(entry.key) as List)[0] == token &&
              (jsonDecode(entry.key) as List)[1] == party &&
              (jsonDecode(entry.key) as List)[3]
                  .toString()
                  .startsWith('/api/v1/production/'))
            {...entry.value, 'path': (jsonDecode(entry.key) as List)[3]}
      ];
  List<Map<String, dynamic>> projectsPending({String? token, String? party}) =>
      [
        for (final entry in _pending.entries)
          if ((jsonDecode(entry.key) as List)[0] == token &&
              (jsonDecode(entry.key) as List)[1] == party &&
              (jsonDecode(entry.key) as List)[3]
                  .toString()
                  .startsWith('/api/v1/projects/'))
            {...entry.value, 'path': (jsonDecode(entry.key) as List)[3]}
      ];
  List<Map<String, dynamic>> financePending({String? token, String? party}) => [
        for (final entry in _pending.entries)
          if ((jsonDecode(entry.key) as List)[0] == token &&
              (jsonDecode(entry.key) as List)[1] == party &&
              (jsonDecode(entry.key) as List)[3]
                  .toString()
                  .startsWith('/api/v1/finance/'))
            {...entry.value, 'path': (jsonDecode(entry.key) as List)[3]}
      ];
  List<Map<String, dynamic>> operationsPending(
          {String? token, String? party}) =>
      [
        for (final entry in _pending.entries)
          if ((jsonDecode(entry.key) as List)[0] == token &&
              (jsonDecode(entry.key) as List)[1] == party &&
              (jsonDecode(entry.key) as List)[3]
                  .toString()
                  .startsWith('/api/v1/operations/'))
            {...entry.value, 'path': (jsonDecode(entry.key) as List)[3]}
      ];
  List<Map<String, dynamic>> artistsPending({String? token, String? party}) => [
        for (final entry in _pending.entries)
          if ((jsonDecode(entry.key) as List)[0] == token &&
              (jsonDecode(entry.key) as List)[1] == party &&
              (jsonDecode(entry.key) as List)[3]
                  .toString()
                  .startsWith('/api/v1/artists/'))
            {...entry.value, 'path': (jsonDecode(entry.key) as List)[3]}
      ];
  final _random = Random.secure();

  String _newKey() =>
      'app-${List.generate(24, (_) => _random.nextInt(256).toRadixString(16).padLeft(2, '0')).join()}';

  Future<Map<String, dynamic>> ordinaryIdentity(
    String token,
    String accountId, {
    Map<String, dynamic>? body,
  }) =>
      _send(
        body == null ? 'GET' : 'POST',
        '/api/v1/me/identity-verification',
        token: token,
        phase3AccountId: accountId,
        body: body,
        key: body == null ? null : _newKey(),
      );

  Future<Map<String, dynamic>> nativeArtistIdentity({
    required String token,
    required String accountId,
    required String party,
    required String person,
    String? sessionId,
    Map<String, dynamic>? body,
  }) {
    final id = RegExp(r'^[a-f0-9-]{36}$');
    if (!id.hasMatch(person) || (sessionId != null && !id.hasMatch(sessionId))) {
      throw const AccountError(400, 'INVALID_ID');
    }
    final root = '/api/v1/artists/people/$person/identity/native';
    final method = body == null && sessionId == null ? 'GET' : 'POST';
    return _send(method, sessionId == null ? root : '$root/$sessionId/query',
        token: token, phase3AccountId: accountId, party: party,
        body: sessionId == null ? body : const {},
        key: method == 'POST' ? _newKey() : null);
  }

  static const jointCheckout = bool.fromEnvironment('CLIENT_TEST_ONLY') &&
      String.fromEnvironment('JX_ACCOUNT_API_URL') == 'http://127.0.0.1:54418';
  bool get isolatedStockCheckout => jointCheckout && isolatedCommerce;

  String get transferEndpoint => _dio.options.baseUrl;

  // A server-side simulation capability is also required. This never enables a real provider.
  bool get isolatedCommerce {
    final uri = Uri.tryParse(transferEndpoint);
    return !const bool.fromEnvironment('dart.vm.product') &&
        uri?.scheme=='http' && const {'localhost','127.0.0.1'}.contains(uri?.host);
  }

  Future<Map<String, dynamic>> request(
    String method,
    String path, {
    String? accountId,
    String? token,
    String? party,
    Map<String, dynamic>? body,
    Map<String, dynamic>? query,
    int? version,
    String? operationKey,
    Uint8List? bytes,
    void Function(int sent, int total)? onSendProgress,
    FutureOr<void> Function(Map<String, dynamic>)? validate,
    CancelToken? cancelToken,
  }) async {
    final started = _supplyEpoch;
    final store = _tradeRecovery;
    final recoverable = store != null &&
        accountId != null &&
        token != null &&
        party != null &&
        path.startsWith('/api/v1/trade/');
    if (recoverable) {
      try {
        final rows = await store.read(accountId, party);
        if (started != _supplyEpoch) {
          throw const AccountError(0, 'CONTEXT_CHANGED');
        }
        for (final row in rows) {
          final scope = _scope('POST', row['path'], token, party);
          final fp = jsonEncode([
            token,
            party,
            'POST',
            row['path'],
            row['body'],
            row['version'],
            row['query'],
            null
          ]);
          if (!_pending.containsKey(scope) && !_running.containsKey(fp)) {
            _keys[fp] = row['key'];
            _pending[scope] = {
              'fingerprint': fp,
              'key': row['key'],
              'body': row['body'],
              'version': row['version'],
              'query': row['query'],
              'bytes': null,
              'resultId': row['resultId'],
              'code': 'NETWORK_UNKNOWN'
            };
          }
        }
      } on AccountError {
        rethrow;
      } catch (_) {
        throw const AccountError(0, 'TRADE_RECOVERY_STORAGE_UNAVAILABLE');
      }
    }
    return _request(method, path,
        accountId: recoverable || phase3RequestPath(path) ? accountId : null,
        token: token,
        party: party,
        body: body,
        query: query,
        version: version,
        operationKey: operationKey,
        bytes: bytes,
        onSendProgress: onSendProgress,
        validate: validate,
        cancelToken: cancelToken);
  }

  Future<Map<String, dynamic>> _request(
    String method,
    String path, {
    String? accountId,
    String? token,
    String? party,
    Map<String, dynamic>? body,
    Map<String, dynamic>? query,
    int? version,
    String? operationKey,
    Uint8List? bytes,
    void Function(int sent, int total)? onSendProgress,
    FutureOr<void> Function(Map<String, dynamic>)? validate,
    CancelToken? cancelToken,
  }) {
    // This POST is a private, ephemeral read. Keep its body out of command
    // fingerprints, retry state and persistent recovery.
    if (path == auditionDistanceSearchPath) {
      if (method != 'POST' ||
          token == null ||
          party != null ||
          body == null ||
          query != null ||
          version != null ||
          operationKey != null ||
          bytes != null) {
        return Future.error(const AccountError(400, 'INVALID_DISTANCE_QUERY'));
      }
      return _send(method, path, token: token, body: body);
    }
    // Heartbeats are ephemeral samples, never queued or assigned a command key.
    final usage = path.startsWith('/api/v1/privacy/usage');
    final writing = method != 'GET' &&
        !(method == 'POST' && path == '/api/v1/privacy/usage/pulse');
    if (operationKey != null &&
        (!writing ||
            !phase3RequestPath(path) &&
                !RegExp(r'^/api/v1/cocreation/(?:rooms/[0-9a-f-]{36}/invite-links|invite-links/(?:claim|[0-9a-f-]{36}/revoke))$')
                    .hasMatch(path) ||
            !RegExp(r'^app-[a-f0-9]{48}$').hasMatch(operationKey))) {
      return Future.error(const AccountError(400, 'INVALID_OPERATION_KEY'));
    }
    // Multipart recovery owns its own write-ahead keys and reads the server
    // before deciding whether the previous version needs to be replayed.
    if (path == '/api/v1/media/transfers' ||
        path.startsWith('/api/v1/media/transfers/')) {
      if (writing && operationKey == null) {
        return Future.error(const AccountError(400, 'INVALID_OPERATION_KEY'));
      }
      return _send(method, path,
          token: token,
          phase3AccountId: accountId,
          party: party,
          body: body,
          version: version,
          key: operationKey,
          cancelToken: cancelToken);
    }
    final supply = _privateRequestPath(path) && !usage;
    final started = _supplyEpoch;
    final accountStarted = _accountEpoch;
    final phone = path.startsWith('/api/v1/me/phone-changes') || usage;
    bool current() =>
        (!supply || started == _supplyEpoch) &&
        (!phone || accountStarted == _accountEpoch);
    body = body == null
        ? null
        : Map<String, dynamic>.from(jsonDecode(jsonEncode(body)) as Map);
    bytes = bytes == null ? null : Uint8List.fromList(bytes);
    // Includes account, acting identity, original version and original input.
    // An uncertain retry must send exactly the same operation and key.
    final fingerprint = jsonEncode([
      token,
      party,
      method,
      path,
      body,
      version,
      query,
      bytes == null ? null : sha256.convert(bytes).toString()
    ]);
    final scope = _scope(method, path, token, party);
    final unresolved = _pending[scope];
    if (writing &&
        unresolved != null &&
        unresolved['fingerprint'] != fingerprint) {
      return Future.error(const AccountError(409, 'PENDING_OPERATION_CHANGED'));
    }
    if (writing &&
        supply &&
        _running.keys.any((active) =>
            active != fingerprint &&
            jsonEncode((jsonDecode(active) as List).take(4).toList()) ==
                scope)) {
      return Future.error(const AccountError(409, 'PENDING_OPERATION_CHANGED'));
    }
    if (writing && _running.containsKey(fingerprint)) {
      return _running[fingerprint]!;
    }
    final key = writing
        ? _keys.putIfAbsent(fingerprint, () => operationKey ?? _newKey())
        : null;
    if (operationKey != null && key != operationKey) {
      return Future.error(const AccountError(409, 'PENDING_OPERATION_CHANGED'));
    }
    String? resultId = unresolved?['resultId'];
    Future<Map<String, dynamic>> send() {
      if (!current()) {
        return Future.error(const AccountError(0, 'CONTEXT_CHANGED'));
      }
      return _send(method, path,
          token: token,
          phase3AccountId: phase3RequestPath(path) ? accountId : null,
          party: party,
          body: body,
          query: query,
          version: version,
          key: key,
          bytes: bytes,
          onSendProgress: onSendProgress == null
              ? null
              : (sent, total) {
                  if (current()) onSendProgress(sent, total);
                });
    }

    final consume = method == 'POST' &&
        (path == '/api/v1/trade/payments' ||
            path == '/api/v1/wallet/recharges' ||
            path == '/api/v1/redemption/draws' ||
            RegExp(r'^/api/v1/trade/payments/[a-f0-9-]{36}/reconciliation$')
                .hasMatch(path));
    Future<Map<String, dynamic>> transport(String m, String p,
        {Map<String, dynamic>? body,
        Map<String, dynamic>? query,
        String? key}) {
      if (!current()) {
        return Future.error(const AccountError(0, 'CONTEXT_CHANGED'));
      }
      final originalPayment =
          RegExp(r'^/api/v1/trade/payments/([a-f0-9-]{36})/reconciliation$')
              .firstMatch(path);
      final originalRead = m == 'GET' &&
          originalPayment != null &&
          p == '/api/v1/trade/records/${originalPayment[1]}';
      if (!originalRead &&
          !p.startsWith('/api/v1/wallet/consumer-risk/') &&
          !RegExp(r'^/api/v1/redemption/pools/[a-f0-9-]{36}$').hasMatch(p)) {
        return Future.error(const AccountError(400, 'CONSUMER_TARGET_INVALID'));
      }
      return _send(m, p,
          token: token,
          party: p.startsWith('/api/v1/redemption/pools/') ? null : party,
          body: body,
          query: query,
          key: key);
    }

    final durable = writing && !phase3RequestPath(path) && !path.endsWith('/distance-location') && accountId != null && _tradeRecovery != null;
    Map<String, dynamic> recoveryRow() => {
          'account': accountId,
          'party': party,
          'method': method,
          'path': path,
          'key': key,
          'body': body,
          'query': query,
          'version': version,
          'resultId': resultId
        };
    Future<void> persist() async {
      if (!durable) return;
      if (method != 'POST' || bytes != null) {
        throw const AccountError(400, 'TRADE_RECOVERY_COMMAND_UNSUPPORTED');
      }
      try {
        await _tradeRecovery.save(recoveryRow());
      } catch (_) {
        throw const AccountError(0, 'TRADE_RECOVERY_STORAGE_UNAVAILABLE',
            uncertain: true);
      }
    }

    final future = (() async {
      await persist();
      if (!current()) throw const AccountError(0, 'CONTEXT_CHANGED');
      return consume && consumptionGuard != null
          ? consumptionGuard!(path, body, key!, party, send, transport)
          : send();
    })()
        .then((data) async {
      if (!current()) throw const AccountError(0, 'CONTEXT_CHANGED');
      if (data['id'] is String) resultId = data['id'];
      await persist();
      if (!current()) throw const AccountError(0, 'CONTEXT_CHANGED');
      await validate?.call(data);
      if (!current()) throw const AccountError(0, 'CONTEXT_CHANGED');
      if (durable) {
        try {
          await _tradeRecovery.remove(accountId, key!);
        } catch (_) {
          throw const AccountError(0, 'TRADE_RECOVERY_STORAGE_UNAVAILABLE',
              uncertain: true);
        }
      }
      if (!current()) throw const AccountError(0, 'CONTEXT_CHANGED');
      return data;
    }).then((data) {
      if (writing) {
        _keys.remove(fingerprint);
        _pending.remove(scope);
      }
      return data;
    }, onError: (Object error, StackTrace stack) async {
      if (!current()) throw const AccountError(0, 'CONTEXT_CHANGED');
      if (writing && error is AccountError) {
        if (error.uncertain ||
            unresolved != null &&
                method == 'POST' &&
                (originalOperationKinds.containsKey(path) ||
                    path.startsWith('/api/v1/trade/'))) {
          _pending[scope] = {
            'fingerprint': fingerprint,
            'key': key,
            'body': body,
            'version': version,
            'bytes': bytes,
            'query': query,
            'code': error.code,
            'resultId': error.resultId ?? resultId,
          };
        } else {
          if (durable) {
            try {
              await _tradeRecovery.remove(accountId, key!);
            } catch (_) {
              throw const AccountError(0, 'TRADE_RECOVERY_STORAGE_UNAVAILABLE',
                  uncertain: true);
            }
          }
          _keys.remove(fingerprint);
          _pending.remove(scope);
        }
      }
      Error.throwWithStackTrace(error, stack);
    });
    if (!writing) return future;
    final tracked = future.whenComplete(() {
      if (current()) _running.remove(fingerprint);
    });
    _running[fingerprint] = tracked;
    return tracked;
  }

  Future<Map<String, dynamic>> _send(
    String method,
    String path, {
    String? token,
    String? phase3AccountId,
    String? party,
    Map<String, dynamic>? body,
    Map<String, dynamic>? query,
    int? version,
    String? key,
    Uint8List? bytes,
    void Function(int sent, int total)? onSendProgress,
    CancelToken? cancelToken,
  }) async {
    final uri = Uri.tryParse(_dio.options.baseUrl);
    if (uri == null ||
        !uri.hasAuthority ||
        !['http', 'https'].contains(uri.scheme)) {
      throw const AccountError(503, 'ACCOUNT_API_NOT_CONFIGURED');
    }
    try {
      final response = await _dio.request<dynamic>(
        path,
        data: bytes ?? body,
        queryParameters: query,
        onSendProgress: onSendProgress,
        cancelToken: cancelToken,
        options: Options(method: method,
            receiveTimeout: phase3RequestPath(path) && path.endsWith('/complete')
                ? const Duration(seconds: 570) : null,
            headers: {
          'Content-Type':
              bytes == null ? 'application/json' : 'application/octet-stream',
          if (token != null) 'Authorization': 'Bearer $token',
          if (party != null) 'X-Acting-Party': party,
          if (key != null) 'Idempotency-Key': key,
          if (version != null) 'If-Match': '"$version"',
        }),
      );
      final status = response.statusCode ?? 0;
      final envelope = response.data;
      if (status >= 200 && status < 300 &&
          (phase3RequestPath(path) ||
              path == '/api/v1/me/identity-verification' ||
              RegExp(r'^/api/v1/artists/people/[a-f0-9-]{36}/identity/native(?:/[a-f0-9-]{36}/query)?$').hasMatch(path))) {
        final meta = envelope is Map ? envelope['meta'] : null;
        if (meta is! Map ||
            meta['actor'] is! Map ||
            meta['actor']['account_id'] != phase3AccountId ||
            phase3AccountId == null ||
            meta['acting_party'] != party ||
            meta['request_id'] is! String ||
            envelope is! Map ||
            !envelope.containsKey('data')) {
          throw AccountError(status, 'INVALID_RESPONSE', uncertain: method != 'GET');
        }
        if (method == 'GET' && envelope['data'] == null) return {};
      }
      if (status >= 200 &&
          status < 300 &&
          envelope is Map &&
          envelope['data'] is Map) {
        return Map<String, dynamic>.from(envelope['data'] as Map);
      }
      final error = envelope is Map ? envelope['error'] : null;
      final code = error is Map ? '${error['code']}' : 'INVALID_RESPONSE';
      final retrySeconds =
          int.tryParse(response.headers.value('retry-after') ?? '');
      throw AccountError(status, code,
          details:
              safeAccountErrorDetails(error is Map ? error['details'] : null),
          resultId: error is Map &&
                  error['details'] is Map &&
                  error['details']['record_id'] is String
              ? error['details']['record_id'] as String
              : null,
          retryAt: status == 429 && retrySeconds != null && retrySeconds >= 0
              ? DateTime.now().add(Duration(seconds: retrySeconds))
              : null,
          uncertain: code != 'SMS_CHALLENGE_UNAVAILABLE' &&
              // This endpoint rejects before creating a recharge command.
              !(path == '/api/v1/wallet/recharges' &&
                  status == 503 &&
                  code == 'CUSTODY_PROVIDER_NOT_CONNECTED') &&
              (status == 0 ||
                  status >= 500 ||
                  (status >= 200 && status < 300) ||
                  [
                    'IDEMPOTENCY_IN_PROGRESS',
                    'COMMIT_OUTCOME_UNKNOWN',
                    'UPLOAD_RECONCILIATION_REQUIRED',
                    'ASSET_UPLOAD_RECONCILIATION_REQUIRED'
                  ].contains(code)));
    } on DioException {
      throw const AccountError(0, 'NETWORK_UNKNOWN', uncertain: true);
    }
  }

  Future<Uint8List> readProductionRange(String path, {
    required String token, required String party, required String variant,
    required int start, required int end, required int size,
  }) async {
    if (!RegExp(r'^/api/v1/production/versions/[a-f0-9-]{36}/content$').hasMatch(path) ||
        !const {'preview', 'final'}.contains(variant) || end >= size) {
      throw const AccountError(400, 'INVALID_RANGE');
    }
    return (await _readPrivateRange(path, token: token, party: party, start: start,
        end: end, size: size, type: 'video/mp4', query: {'variant': variant})).bytes;
  }

  Future<({Uint8List bytes, String mediaType})> readHandoverMaterial(String path, {
    required String token, required String party, required void Function() check,
  }) async {
    if (!RegExp(r'^/api/v1/production/projects/[a-f0-9-]{36}/handover/materials/[a-f0-9-]{36}/content$').hasMatch(path)) {
      throw const AccountError(400, 'INVALID_RANGE');
    }
    const part = 8 * 1024 * 1024;
    final first = await _readPrivateRange(path, token: token, party: party, start: 0, end: part - 1);
    check();
    final buffer = BytesBuilder(copy: false)..add(first.bytes);
    while (buffer.length < first.size) {
      final start = buffer.length;
      final end = start + part < first.size ? start + part - 1 : first.size - 1;
      final next = await _readPrivateRange(path, token: token, party: party, start: start,
          end: end, size: first.size, type: first.type);
      check();
      buffer.add(next.bytes);
    }
    return (bytes: buffer.takeBytes(), mediaType: first.type);
  }

  Future<({Uint8List bytes, int size, String type})> _readPrivateRange(String path, {
    required String token, required String party, required int start, required int end,
    int? size, String? type, Map<String, dynamic>? query,
  }) async {
    final uri = Uri.tryParse(_dio.options.baseUrl);
    if (uri == null || !uri.hasAuthority || !['http', 'https'].contains(uri.scheme)) {
      throw const AccountError(503, 'ACCOUNT_API_NOT_CONFIGURED');
    }
    if (start < 0 || end < start || end - start + 1 > 8 * 1024 * 1024) {
      throw const AccountError(400, 'INVALID_RANGE');
    }
    try {
      final response = await _dio.get<ResponseBody>(path,
          queryParameters: query,
          options: Options(responseType: ResponseType.stream, followRedirects: false, headers: {
            'Authorization': 'Bearer $token',
            'X-Acting-Party': party,
            'Range': 'bytes=$start-$end',
          }));
      final status = response.statusCode ?? 0, body = response.data?.stream;
      if (body == null) throw AccountError(status, 'PRIVATE_CONTENT_MISMATCH');
      final range = RegExp(r'^bytes (\d+)-(\d+)/(\d+)$').firstMatch(response.headers.value('content-range') ?? '');
      final total = int.tryParse(range?.group(3) ?? '') ?? 0;
      final last = end < total ? end : total - 1;
      final length = last - start + 1;
      final media = response.headers.value('content-type')?.split(';').first ?? '';
      const materialTypes = {'image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif',
        'audio/mpeg', 'audio/wav', 'audio/mp4', 'audio/x-m4a', 'video/mp4',
        'application/pdf', 'application/octet-stream', 'text/plain'};
      if (status != 206 || length < 1 || (size == null ? total > 25 * 1024 * 1024 : total != size) ||
          range?.group(1) != '$start' || range?.group(2) != '$last' ||
          response.headers.value('content-length') != '$length' ||
          (type == null ? !materialTypes.contains(media) : media != type)) {
        await body.listen((_) {}).cancel();
        throw AccountError(status, 'PRIVATE_CONTENT_MISMATCH');
      }
      final bytes = BytesBuilder(copy: false);
      await for (final part in body) {
        if (part.length > length - bytes.length) {
          throw const AccountError(503, 'PRIVATE_CONTENT_MISMATCH');
        }
        bytes.add(part);
      }
      if (bytes.length != length) throw const AccountError(503, 'PRIVATE_CONTENT_MISMATCH');
      return (bytes: bytes.takeBytes(), size: total, type: media);
    } on DioException {
      throw const AccountError(0, 'NETWORK_UNKNOWN');
    }
  }

  Future<Uint8List> readBytes(String path,
      {required String token,
      String? party,
      Map<String, dynamic>? query,
      void Function(String type)? onMediaType}) async {
    final uri = Uri.tryParse(_dio.options.baseUrl);
    if (uri == null ||
        !uri.hasAuthority ||
        !['http', 'https'].contains(uri.scheme)) {
      throw const AccountError(503, 'ACCOUNT_API_NOT_CONFIGURED');
    }
    final productionContent = RegExp(
        r'^/api/v1/production/versions/[a-f0-9-]{36}/content$').hasMatch(path);
    final artistContent = RegExp(r'^/api/v1/artists/assets/[a-f0-9-]{36}/content$').hasMatch(path);
    final artistType = query?['artist_checked_type'];
    if (phase3RequestPath(path) || productionContent && query?['phase3_text'] == true ||
        artistContent && artistType is String) {
      final params = query == null ? null : (Map.of(query)..remove('phase3_text')..remove('artist_checked_type'));
      try {
        final response = await _dio.get<ResponseBody>(path,
            queryParameters: params,
            options: Options(
                responseType: ResponseType.stream,
                headers: {
                  'Authorization': 'Bearer $token',
                  if (party != null) 'X-Acting-Party': party,
                      }));
        final status = response.statusCode ?? 0;
        final stream = response.data?.stream;
        if (stream == null) throw AccountError(status, 'INVALID_BINARY_RESPONSE');
        final type = response.headers.value('content-type')?.split(';').first;
        if (status != 200 || !{if (productionContent) 'text/plain',
          if (artistContent && artistType is String) artistType,
          if (!productionContent) ...['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif',
              'audio/mpeg', 'audio/wav', 'audio/mp4', 'audio/x-m4a'],
          'application/octet-stream'}.contains(type)) {
          await stream.listen((_) {}).cancel();
          throw AccountError(status, 'PRIVATE_MATERIAL_UNAVAILABLE');
        }
        const limit = 25 * 1024 * 1024;
        final buffer = BytesBuilder(copy: false);
        await for (final chunk in stream) {
          if (buffer.length + chunk.length > limit) {
            throw const AccountError(413, 'PRIVATE_MATERIAL_TOO_LARGE_FOR_PREVIEW');
          }
          buffer.add(chunk);
        }
        if (type != null) onMediaType?.call(type);
        return buffer.takeBytes();
      } on DioException {
        throw const AccountError(0, 'NETWORK_UNKNOWN');
      }
    }
    try {
      final response = await _dio.get<List<int>>(path,
          queryParameters: query,
          options: Options(
              responseType: ResponseType.bytes,
              followRedirects: false,
              headers: {
                'Authorization': 'Bearer $token',
                if (party != null) 'X-Acting-Party': party
              }));
      final mediaType =
          response.headers.value('content-type')?.split(';').first;
      final stockVideoPath = RegExp(
        r'^/api/v1/stock/(?:catalog/[a-fA-F0-9-]{36}/preview|listings/[a-fA-F0-9-]{36}/files/(?:full|preview)|purchases/[a-fA-F0-9-]{36}/content)$',
      ).hasMatch(path);
      final stockCoverPath = RegExp(
        r'^/api/v1/stock/catalog/[a-fA-F0-9-]{36}/cover$',
      ).hasMatch(path);
      final artistPortraitPreview =
          RegExp(r'^/api/v1/artists/catalog/[a-f0-9-]{36}/assets/[a-f0-9-]{36}/content$')
                  .hasMatch(path) &&
              const [640, 1280].contains(query?['preview_edge']);
      final directoryCoverPath =
          RegExp(r'^/api/v1/directory/organizations/[a-fA-F0-9-]{36}/cover$')
              .hasMatch(path);
      if (response.statusCode == 200 &&
          response.data != null &&
          (artistPortraitPreview
              ? mediaType == 'image/jpeg' &&
                  response.data!.isNotEmpty &&
                  response.data!.length <= 2 * 1024 * 1024
              : mediaType == 'application/octet-stream' ||
                  stockVideoPath && mediaType == 'video/mp4' ||
                  stockCoverPath && mediaType == 'image/jpeg' ||
                  directoryCoverPath &&
                      ['image/jpeg', 'image/png'].contains(mediaType))) {
        return Uint8List.fromList(response.data!);
      }
      String code = 'INVALID_BINARY_RESPONSE';
      try {
        final decoded = jsonDecode(utf8.decode(response.data ?? []));
        if (decoded is Map && decoded['error'] is Map) {
          code = '${decoded['error']['code']}';
        }
      } catch (_) {}
      final seconds = int.tryParse(response.headers.value('retry-after') ?? '');
      throw AccountError(response.statusCode ?? 0, code,
          retryAt: response.statusCode == 429 && seconds != null && seconds >= 0
              ? DateTime.now().add(Duration(seconds: seconds))
              : null);
    } on DioException {
      throw const AccountError(0, 'NETWORK_UNKNOWN');
    }
  }
}

class AccountError implements Exception {
  const AccountError(this.status, this.code,
      {this.uncertain = false,
      this.retryAt,
      this.resultId,
      this.details = const []});
  final int status;
  final String code;
  final bool uncertain;
  final DateTime? retryAt;
  final String? resultId;
  final List<Map<String, String>> details;
  String get message {
    switch (code) {
      case 'ACCOUNT_API_NOT_CONFIGURED':
        return '账号服务地址尚未配置，请联系开发者配置后再登录。';
      case 'IDEMPOTENCY_IN_PROGRESS':
        return '上次操作还在处理中，请稍后重试原操作核对结果。';
      case 'TRADE_RECOVERY_STORAGE_UNAVAILABLE':
        return '无法读取或保存原交易请求，请恢复本机存储后继续核对；不会另建同一笔操作。';
      case 'PENDING_OPERATION_CHANGED':
        return '上次操作的结果尚未确认，请先重试原内容核对结果，再发起新的操作。';
      case 'CONSUMER_POLICY_NOT_CONFIGURED':
        return '活动保护规则待审核，暂不可参与。';
      case 'LOTTERY_PARTICIPATION_LIMIT':
        return '当前抽奖次数或当日晶钻消耗已达到规则上限，请稍后再参与，不要更换请求重复提交。';
      case 'CONSUMER_RISK_PREVIEW_CHANGED':
      case 'CONSUMER_RISK_CONFIRMATION_EXPIRED':
      case 'CONSUMER_RISK_CONFIRMATION_REQUIRED':
        return '消费提示需要更新，请重新读取并主动确认原操作。';
      case 'CONTEXT_CHANGED':
        return '账号或身份已切换，请在当前身份下重新操作。';
      case 'SMS_NOT_READY':
        return '验证码暂不可用，发送结果未确认，请稍后重试核对。';
      case 'SMS_CHALLENGE_UNAVAILABLE':
        return '该次验证码已失效或不可用，请重新获取验证码。';
      case 'NETWORK_UNKNOWN':
        return '网络中断，暂时无法确认结果。请保留原内容重试，系统不会另建同一笔操作。';
      case 'INVITATION_EXPIRED':
        return '邀请已过期，请机构负责人重新邀请。';
      case 'INVITATION_NOT_PENDING':
        return '这份邀请已经处理，请刷新查看当前状态。';
      case 'INVALID_EXPIRY':
        return '请选择有效的邀请截止日期和时间。';
      case 'INVALID_ID':
        return '账号编号格式不正确，请复制对方提供的完整账号编号。';
      case 'INVALID_CREDENTIALS':
      case 'INVALID_CODE':
      case 'INVALID_CHALLENGE':
        return '验证码无效或已过期，请核对后重试。';
    }
    switch (status) {
      case 400:
        return '填写内容不符合要求，请检查手机号、验证码或表单内容。';
      case 401:
        return '登录已失效或验证未通过，请重新验证手机号。';
      case 403:
        return '当前身份没有权限执行此操作。';
      case 404:
        return '内容不存在或当前账号无权查看，请刷新列表。';
      case 409:
        return '这项操作与当前记录冲突，请刷新核对后再操作。';
      case 412:
        return '记录已被更新。请刷新后核对最新内容，再重新提交。';
      case 422:
        return '当前状态无法执行这项操作，请刷新核对。';
      case 428:
        return '缺少记录版本，请刷新页面后重新操作。';
      case 429:
        return '操作过于频繁，请稍后再试。';
      case 503:
        return '服务暂时不可用，结果尚未确认；请保留原内容，稍后重试核对。';
      default:
        return '账号服务暂时无法返回有效结果，请稍后重试。';
    }
  }

  @override
  String toString() => message;
}

/// Only fixed identifiers and reasons are retained, never raw server text.
List<Map<String, String>> safeAccountErrorDetails(dynamic value) {
  if (value is! List) return const [];
  const reasons = {
    'REQUIRED',
    'INVALID_CHOICE',
    'TOO_LONG',
    'INVALID_TYPE',
    'ATTACHMENT_NOT_SUPPORTED',
    'ATTACHMENT_SUBMISSION_NOT_READY',
    'UNKNOWN_FIELD',
    'TOO_LARGE',
  };
  final field = RegExp(r'^(answers|responses)(\.[a-z][a-z0-9_]{0,63})?$');
  return List.unmodifiable([
    for (final item in value.take(40))
      if (item is Map &&
          item['field'] is String &&
          (field.hasMatch(item['field']) && reasons.contains(item['reason']) ||
              item['field'] == 'notice' && item['reason'] == 'WITHDRAWN'))
        Map<String, String>.unmodifiable({
          'field': item['field'] as String,
          'reason': item['reason'] as String,
        }),
  ]);
}
