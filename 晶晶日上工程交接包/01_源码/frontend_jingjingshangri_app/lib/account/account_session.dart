import 'dart:async';
import 'dart:convert';
import 'package:flutter/foundation.dart';
import 'package:dio/dio.dart' show CancelToken;
import 'account_api.dart';

// Expected usage/decision denials clear the current preview in its page, but
// do not revoke the family's entire account area or erase a pending command.
bool _scopedContractDenial(String path, AccountError error) =>
    (path == '/api/v1/cocreation/invite-links/claim' &&
        error.code == 'COCREATION_INVITE_LINK_UNAVAILABLE') ||
    path.startsWith('/api/v1/guardians/') &&
        const {
          'GUARDIAN_DISABLED',
          'MINOR_NIGHT_RESTRICTED',
          'GUARDIAN_USAGE_SESSION_REQUIRED',
          'MINOR_DAILY_TIME_LIMIT',
          'MINOR_SPEND_NOT_ALLOWED',
          'MINOR_DAILY_SPEND_LIMIT',
          'MINOR_CONTENT_POOL_NOT_ENABLED',
          'UNDER_14_PROCESSING_DISABLED',
          'GUARDIAN_LINK_NOT_ACTIVE',
          'GUARDIAN_NOT_FOUND',
          'GUARDIAN_CONTENT_NOT_FOUND',
        }.contains(error.code) ||
    RegExp(r'^/api/v1/auditions/bookings/[0-9a-fA-F-]{36}/delivery-options$')
            .hasMatch(path) &&
        const {
          'MCN_EMPLOYEE_SCOPE_REQUIRED',
          'ARTIST_DELEGATION_REQUIRED',
          'AUDITION_PARTY_FORBIDDEN',
          'AUDITION_NOT_FOUND',
          'ARTIST_NOT_FOUND',
          'ARTIST_AVATAR_NOT_FOUND',
        }.contains(error.code);

/// New account state stays in memory. No tokens or private account lists are
/// written to the legacy preferences; app restart requires phone verification.
class AccountSession extends ChangeNotifier {
  AccountSession({AccountApi? api})
      : api = api ?? AccountApi(persistTrade: true);
  final AccountApi api;
  String? _token;
  String? authNotice;
  final _pendingRevocations = <String>{};
  bool get hasPendingLogout => _pendingRevocations.isNotEmpty;
  int _partyRead = 0;
  final _unavailableParties = <String>{};
  String? partyNotice;
  Map<String, dynamic>? account;
  Map<String, dynamic>? selected;
  List<Map<String, dynamic>> parties = [];
  String? partiesCursor;
  final List<Map<String, dynamic>> sentInvitations = [];
  int _epoch = 0;
  int get epoch => _epoch;
  int _loginEpoch = 0;
  int get loginEpoch => _loginEpoch;
  int usagePreferencesRevision = 0;
  String? _usagePreferencesKey;
  int? _restReminderMinutes;
  int? get restReminderMinutes => _restReminderMinutes;
  final _domainDenials = <String>{};
  bool isDomainDenied(String prefix) => _domainDenials.contains(prefix);
  List<Map<String, dynamic>> pendingForPrefix(String prefix,
          {bool personal = false}) =>
      api.pendingForPrefix(prefix,
          token: _token, party: personal ? null : partyId);

  void denyDomain(String prefix) {
    if (!additionalBusinessPrefixes.contains(prefix)) {
      throw ArgumentError.value(prefix, 'prefix', 'Unknown business domain');
    }
    if (_domainDenials.contains(prefix)) return;
    _epoch++;
    operationsTargets.clear();
    api.clearSupplyOperations();
    _domainDenials.add(prefix);
    notifyListeners();
  }

  Future<void> retryDomainAccess(String prefix, {bool personal = false}) async {
    final started = _epoch;
    final originalParty = partyId;
    if (personal) {
      await read('/api/v1/me');
    } else {
      await loadParties();
      await refreshParty();
    }
    _check(started);
    if (!personal && partyId != originalParty) {
      throw const AccountError(0, 'CONTEXT_CHANGED');
    }
    _domainDenials.remove(prefix);
    notifyListeners();
  }

  bool get stockAccessDenied => isDomainDenied('/api/v1/stock/');
  List<Map<String, dynamic>> get stockPending =>
      pendingForPrefix('/api/v1/stock/');
  void denyStock() => denyDomain('/api/v1/stock/');
  Future<void> retryStockAccess() => retryDomainAccess('/api/v1/stock/');
  bool get noticesAccessDenied => isDomainDenied('/api/v1/notices/');
  List<Map<String, dynamic>> get noticesPending =>
      pendingForPrefix('/api/v1/notices/');
  void denyNotices() => denyDomain('/api/v1/notices/');
  Future<void> retryNoticesAccess() => retryDomainAccess('/api/v1/notices/');
  bool get auditionsAccessDenied => isDomainDenied('/api/v1/auditions/');
  List<Map<String, dynamic>> get auditionsPending =>
      pendingForPrefix('/api/v1/auditions/');
  void denyAuditions() => denyDomain('/api/v1/auditions/');
  Future<void> retryAuditionsAccess() =>
      retryDomainAccess('/api/v1/auditions/');
  bool get walletAccessDenied => isDomainDenied('/api/v1/wallet/');
  List<Map<String, dynamic>> get walletPending =>
      pendingForPrefix('/api/v1/wallet/');
  void denyWallet() => denyDomain('/api/v1/wallet/');
  Future<void> retryWalletAccess() => retryDomainAccess('/api/v1/wallet/');
  bool artistsAccessDenied = false;
  List<Map<String, dynamic>> get artistsPending =>
      api.artistsPending(token: _token, party: partyId);
  void denyArtists() {
    if (artistsAccessDenied) return;
    _epoch++;
    operationsTargets.clear();
    api.clearSupplyOperations();
    artistsAccessDenied = true;
    notifyListeners();
  }

  Future<void> retryArtistsAccess() async {
    await loadParties();
    await refreshParty();
    artistsAccessDenied = false;
    notifyListeners();
  }

  bool operationsAccessDenied = false;
  final operationsTargets = <String, Map<String, String>>{};
  List<Map<String, dynamic>> get operationsPending =>
      api.operationsPending(token: _token, party: partyId);
  void denyOperations() {
    if (operationsAccessDenied) return;
    _epoch++;
    operationsTargets.clear();
    api.clearSupplyOperations();
    operationsAccessDenied = true;
    notifyListeners();
  }

  Future<void> retryOperationsAccess() async {
    await loadParties();
    await refreshParty();
    operationsAccessDenied = false;
    notifyListeners();
  }

  bool financeAccessDenied = false;
  List<Map<String, dynamic>> get financePending =>
      api.financePending(token: _token, party: partyId);
  void denyFinance() {
    if (financeAccessDenied) return;
    _epoch++;
    operationsTargets.clear();
    api.clearSupplyOperations();
    financeAccessDenied = true;
    notifyListeners();
  }

  Future<void> retryFinanceAccess() async {
    await loadParties();
    await refreshParty();
    financeAccessDenied = false;
    notifyListeners();
  }

  bool supplyAccessDenied = false;
  bool licensingAccessDenied = false;
  bool tradeAccessDenied = false;
  bool productionAccessDenied = false;
  bool projectsAccessDenied = false;
  List<Map<String, dynamic>> get projectsPending =>
      api.projectsPending(token: _token, party: partyId);
  void denyProjects() {
    if (projectsAccessDenied) return;
    _epoch++;
    operationsTargets.clear();
    api.clearSupplyOperations();
    projectsAccessDenied = true;
    notifyListeners();
  }

  Future<void> retryProjectsAccess() async {
    await loadParties();
    await refreshParty();
    projectsAccessDenied = false;
    notifyListeners();
  }

  List<Map<String, dynamic>> get productionPending =>
      api.productionPending(token: _token, party: partyId);
  void denyProduction() {
    if (productionAccessDenied) return;
    _epoch++;
    operationsTargets.clear();
    api.clearSupplyOperations();
    productionAccessDenied = true;
    notifyListeners();
  }

  Future<void> retryProductionAccess() async {
    await loadParties();
    await refreshParty();
    productionAccessDenied = false;
    notifyListeners();
  }

  List<Map<String, dynamic>> get tradePending =>
      api.tradePending(token: _token, party: partyId);
  bool gigsAccessDenied = false;
  List<Map<String, dynamic>> get gigsPending =>
      api.gigsPending(token: _token, party: partyId);
  void denyGigs() {
    if (gigsAccessDenied) return;
    _epoch++;
    operationsTargets.clear();
    api.clearSupplyOperations();
    gigsAccessDenied = true;
    notifyListeners();
  }

  Future<void> retryGigsAccess() async {
    await loadParties();
    await refreshParty();
    gigsAccessDenied = false;
    notifyListeners();
  }

  void denyTrade() {
    if (tradeAccessDenied) return;
    _epoch++;
    operationsTargets.clear();
    api.clearSupplyOperations();
    tradeAccessDenied = true;
    notifyListeners();
  }

  Future<void> retryTradeAccess() async {
    await loadParties();
    await refreshParty();
    tradeAccessDenied = false;
    notifyListeners();
  }

  void denyLicensing() {
    if (licensingAccessDenied) return;
    _epoch++;
    operationsTargets.clear();
    api.clearSupplyOperations();
    licensingAccessDenied = true;
    notifyListeners();
  }

  Future<void> retryLicensingAccess() async {
    await loadParties();
    await refreshParty();
    licensingAccessDenied = false;
    notifyListeners();
  }

  void denySupply() {
    if (supplyAccessDenied) return;
    _epoch++;
    operationsTargets.clear();
    api.clearSupplyOperations();
    supplyAccessDenied = true;
    notifyListeners();
  }

  Future<void> retrySupplyAccess() async {
    await loadParties();
    await refreshParty();
    supplyAccessDenied = false;
    notifyListeners();
  }

  bool get isLoggedIn => _token != null;
  String? get partyId => selected?['party']?['id'] as String?;
  Map<String, dynamic>? get party =>
      selected?['party'] as Map<String, dynamic>?;
  bool allows(String action) =>
      _activeMembership &&
      (party?['allowed_actions'] as List? ?? []).contains(action);
  bool get isOwner =>
      _activeMembership &&
      (selected?['membership']?['roles'] as List? ?? []).contains('OWNER');
  bool get _activeMembership =>
      selected?['membership']?['current_status'] == 'ACTIVE' &&
      !['SUSPENDED', 'CLOSED'].contains(party?['current_status']);

  String _authority(Map<String, dynamic>? row) {
    List<String> sorted(dynamic values) =>
        (values as List? ?? []).map((v) => v.toString()).toList()..sort();
    return jsonEncode([
      row?['party']?['id'],
      row?['party']?['current_status'],
      row?['membership']?['current_status'],
      sorted(row?['membership']?['roles']),
      sorted(row?['membership']?['allowed_actions']),
      sorted(row?['party']?['allowed_actions']),
      sorted((row?['party']?['capabilities'] as List? ?? [])
          .map((c) => jsonEncode(
              [c['code'], c['current_status'], sorted(c['allowed_actions'])]))
          .toList())
    ]);
  }

  void _replaceSelected(Map<String, dynamic>? row) {
    final changed = _authority(selected) != _authority(row);
    selected = row;
    if (changed) {
      api.clearSupplyOperations();
      _epoch++;
      operationsTargets.clear();
    }
  }

  Future<Map<String, dynamic>> sendCode(String phone) =>
      api.request('POST', '/api/v1/auth/sms-challenges',
          body: {'phone': phone, 'purpose': 'LOGIN'});

  Future<void> login(String phone, String challengeId, String code) async {
    final started = _epoch;
    final result = await api.request('POST', '/api/v1/auth/sessions',
        body: {'phone': phone, 'challenge_id': challengeId, 'code': code});
    _check(started);
    await api.prepareTradeRecovery(result['account']['id'] as String);
    _check(started);
    _clear();
    authNotice = null;
    _token = result['access_token'] as String;
    account = Map<String, dynamic>.from(result['account'] as Map);
    notifyListeners();
  }

  Future<void> logout() async {
    final token = _token;
    if (token == null) return;
    _pendingRevocations.add(token);
    _clear(); // Hide all private data immediately, even while offline.
    authNotice = '已退出本机，正在通知服务器结束会话。';
    notifyListeners();
    await api.clearTradeRecovery();
    await retryLogout();
  }

  Future<void> retryLogout() async {
    try {
      for (final token in _pendingRevocations.toList()) {
        try {
          await api.request('DELETE', '/api/v1/auth/sessions/current',
              token: token, body: {});
        } on AccountError catch (e) {
          if (e.status != 401) {
            rethrow; // Expired sessions are already unusable.
          }
        }
        _pendingRevocations.remove(token);
      }
      authNotice = '已退出登录。';
    } on AccountError {
      authNotice = '已退出本机；服务器退出结果未确认，请联网后重试通知服务器。';
    }
    notifyListeners();
  }

  void _clear() {
    _loginEpoch++;
    api.clearAccountOperations();
    api.clearSupplyOperations();
    _domainDenials.clear();
    artistsAccessDenied = false;
    supplyAccessDenied = false;
    licensingAccessDenied = false;
    tradeAccessDenied = false;
    gigsAccessDenied = false;
    productionAccessDenied = false;
    projectsAccessDenied = false;
    financeAccessDenied = false;
    operationsAccessDenied = false;
    _epoch++;
    operationsTargets.clear();
    _unavailableParties.clear();
    partyNotice = null;
    _token = null;
    account = null;
    _restReminderMinutes = null;
    _usagePreferencesKey = null;
    usagePreferencesRevision++;
    selected = null;
    parties = [];
    partiesCursor = null;
    sentInvitations.clear();
  }

  void _check(int started) {
    if (started != _epoch) throw const AccountError(0, 'CONTEXT_CHANGED');
  }

  /// The server has already revoked every session after a phone change.
  void requirePhoneRelogin() {
    _clear();
    authNotice = '换号结果请用新手机号重新登录后核对。原账号及其业务保留。';
    notifyListeners();
  }

  bool _publicDirectoryMissing(String path, AccountError error) =>
      error.status == 404 &&
      ['DIRECTORY_NOT_FOUND', 'DIRECTORY_COVER_NOT_FOUND']
          .contains(error.code) &&
      RegExp(r'^/api/v1/directory/organizations/[0-9a-fA-F-]{36}(/cover)?$')
          .hasMatch(path);

  Future<Map<String, dynamic>> _request(
    String method,
    String path, {
    Map<String, dynamic>? body,
    Map<String, dynamic>? query,
    String? actingParty,
    int? version,
    String? operationKey,
    Uint8List? bytes,
    void Function(int sent, int total)? onSendProgress,
    FutureOr<void> Function(Map<String, dynamic>)? validate,
    CancelToken? cancelToken,
  }) async {
    final started = _epoch;
    final loginStarted = _loginEpoch;
    final phoneChange = path.startsWith('/api/v1/me/phone-changes');
    bool current() => phoneChange || path.startsWith('/api/v1/privacy/usage')
        ? loginStarted == _loginEpoch
        : started == _epoch;
    if (phoneChange && actingParty != null) {
      throw const AccountError(400, 'ACTING_PARTY_NOT_ALLOWED');
    }
    if (_token == null) {
      throw const AccountError(401, 'AUTHENTICATION_REQUIRED');
    }
    try {
      final result = await api.request(method, path,
          accountId: account?['id'] as String?,
          token: _token,
          party: actingParty,
          body: body,
          query: query,
          version: version,
          operationKey: operationKey,
          bytes: bytes,
          onSendProgress: onSendProgress == null
              ? null
              : (sent, total) {
                  if (started == _epoch) onSendProgress(sent, total);
                },
          validate: validate,
          cancelToken: cancelToken);
      if (!current()) throw const AccountError(0, 'CONTEXT_CHANGED');
      if (path == '/api/v1/privacy/preferences' &&
          ['GET', 'PATCH'].contains(method)) {
        final minutes = result['rest_reminder_minutes'];
        if (result['personalization'] is bool &&
            result['marketing'] is bool &&
            minutes is int &&
            (minutes == 0 || minutes >= 15 && minutes <= 240) &&
            _usagePreferencesKey !=
                jsonEncode([
                  minutes,
                  result['night_reminder_enabled'],
                  result['quiet_hours']
                ])) {
          _restReminderMinutes = minutes;
          _usagePreferencesKey = jsonEncode([
            minutes,
            result['night_reminder_enabled'],
            result['quiet_hours']
          ]);
          usagePreferencesRevision++;
          notifyListeners();
        }
      }
      return result;
    } on AccountError catch (error) {
      // Revocation of a scoped file, transfer, or review record does not imply
      // revocation of access to all existing artist or production records.
      if ((phase3RequestPath(path) || path.endsWith('/distance-location')) && error.status != 401) {
        rethrow;
      }
      final unopenedWallet = method == 'GET' &&
          path == '/api/v1/wallet/summary' &&
          error.status == 404 &&
          error.code == 'WALLET_NOT_FOUND';
      final youthCatalogue = method == 'GET' &&
          isYouthCatalogueDenial(error) &&
          RegExp(r'^/api/v1/(discovery/(search|matches|recommended-matches|recommendations)|directory/(organizations|featured-artists)|(artists|stock|auditions|notices)/catalog)(/|$)')
              .hasMatch(path);
      if ([403, 404].contains(error.status) &&
          started == _epoch &&
          !unopenedWallet &&
          !youthCatalogue &&
          !_publicDirectoryMissing(path, error) &&
          !_scopedContractDenial(path, error)) {
        for (final prefix in additionalBusinessPrefixes) {
          if (path.startsWith(prefix)) {
            denyDomain(prefix);
            break;
          }
        }
      }
      if ([403, 404].contains(error.status) &&
          path.startsWith('/api/v1/artists/') &&
          !youthCatalogue &&
          started == _epoch) {
        denyArtists();
      }
      if ([403, 404].contains(error.status) &&
          path.startsWith('/api/v1/operations/') &&
          started == _epoch) {
        denyOperations();
      }

      if ([403, 404].contains(error.status) &&
          path.startsWith('/api/v1/finance/') &&
          started == _epoch) {
        denyFinance();
      }

      if ([403, 404].contains(error.status) &&
          path.startsWith('/api/v1/projects/') &&
          started == _epoch) {
        denyProjects();
      }
      if ([403, 404].contains(error.status) &&
          path.startsWith('/api/v1/production/') &&
          started == _epoch) {
        denyProduction();
      }
      if ([403, 404].contains(error.status) &&
          path.startsWith('/api/v1/trade/') &&
          started == _epoch) {
        denyTrade();
      }
      if ([403, 404].contains(error.status) &&
          path.startsWith('/api/v1/gigs/') &&
          !(method == 'GET' &&
              error.status == 404 &&
              error.code == 'NOT_FOUND' &&
              RegExp(r'^/api/v1/gigs/relations/[0-9a-fA-F-]{36}/parties$')
                  .hasMatch(path)) &&
          started == _epoch) {
        denyGigs();
      }
      if (error.status == 403 &&
          path.startsWith('/api/v1/supply/') &&
          started == _epoch) {
        denySupply();
      }
      if (error.status == 403 &&
          path.startsWith('/api/v1/licensing/') &&
          started == _epoch) {
        denyLicensing();
      }
      if (error.status == 401 &&
          current() &&
          !(phoneChange && error.code == 'INVALID_PHONE_CHANGE_CODE')) {
        _clear();
        authNotice = '登录已失效，请重新验证手机号。';
        notifyListeners();
      }
      rethrow;
    }
  }

  Map<String, dynamic>? pending(String method, String path,
          {String? actingParty}) =>
      api.pending(method, path, token: _token, party: actingParty);

  void discardPending(String method, String path, {String? actingParty}) =>
      api.discardPending(method, path, token: _token, party: actingParty);

  /// A historical receipt proves the original write; current detail is read
  /// separately. Neither NOT_OBSERVED nor a later 409 proves that write failed.
  Future<Map<String, dynamic>?> recoverCommitted(String method, String path,
      {required String? actingParty,
      required void Function(Map<String, dynamic>) validate}) async {
    final spec = method == 'POST' ? originalOperationKinds[path] : null;
    final op = pending(method, path, actingParty: actingParty);
    if (spec == null || op == null) return null;
    final started = epoch, key = op['key'];
    final receipt = await read(
        '/api/v1/${spec[0]}/operations/${Uri.encodeComponent(key)}',
        actingParty: actingParty,
        query: {'operation': spec[1]});
    _check(started);
    void require(bool ok) {
      if (!ok) {
        throw const AccountError(200, 'UNEXPECTED_RESPONSE_SHAPE',
            uncertain: true);
      }
    }

    require(receipt['operation'] == spec[1] && receipt['operation_key'] == key);
    if (receipt['outcome'] == 'NOT_OBSERVED') {
      require([
        'request_sha256',
        'record_id',
        'record_kind',
        'original_object_version',
        'original_status'
      ].every((k) => receipt[k] == null));
      return null;
    }
    require(receipt['outcome'] == 'COMMITTED' &&
        receipt['record_kind'] == spec[2] &&
        receipt['request_sha256'] ==
            originalOperationDigest({
              ...Map<String, dynamic>.from(op['body']),
              'party_id': actingParty,
              'operation_key': key
            }) &&
        receipt['record_id'] is String &&
        RegExp(r'^[0-9a-f-]{36}$').hasMatch(receipt['record_id']) &&
        receipt['original_object_version'] is int &&
        receipt['original_object_version'] > 0 &&
        receipt['original_status'] is String);
    final current = await read(
        '/api/v1/${spec[0]}/records/${receipt['record_id']}',
        actingParty: actingParty);
    _check(started);
    require(
        current['id'] == receipt['record_id'] && current['kind'] == spec[2]);
    validate(current);
    require(pending(method, path, actingParty: actingParty)?['key'] == key);
    discardPending(method, path, actingParty: actingParty);
    return current;
  }

  Future<Map<String, dynamic>> read(String path,
          {String? actingParty, Map<String, dynamic>? query, CancelToken? cancelToken}) =>
      _request('GET', path, actingParty: actingParty, query: query, cancelToken: cancelToken);

  Future<Map<String, dynamic>> ordinaryIdentity({
    Map<String, dynamic>? body,
  }) async {
    final token = _token;
    final current = account?['id'];
    if (token == null || current is! String) {
      throw const AccountError(401, 'AUTHENTICATION_REQUIRED');
    }
    final started = _epoch;
    final result = await api.ordinaryIdentity(token, current, body: body);
    _check(started);
    return result;
  }

  Future<Map<String, dynamic>> nativeArtistIdentity(
      String person, {String? sessionId, Map<String, dynamic>? body}) async {
    final token = _token;
    final current = account?['id'];
    final party = partyId;
    if (token == null || current is! String || party == null) {
      throw const AccountError(401, 'AUTHENTICATION_REQUIRED');
    }
    final started = _epoch;
    final result = await api.nativeArtistIdentity(
      token: token, accountId: current, party: party, person: person,
      sessionId: sessionId, body: body,
    );
    _check(started);
    return result;
  }

  Future<Map<String, dynamic>> readAuditionDistances(
          Map<String, dynamic> body) =>
      _request('POST', auditionDistanceSearchPath, body: body);

  Future<Map<String, dynamic>> write(
    String method,
    String path, {
    String? actingParty,
    Map<String, dynamic>? body,
    int? version,
    String? operationKey,
    FutureOr<void> Function(Map<String, dynamic>)? validate,
    CancelToken? cancelToken,
  }) =>
      _request(method, path,
          actingParty: actingParty,
          body: body ?? {},
          version: version,
          operationKey: operationKey,
          validate: validate,
          cancelToken: cancelToken);

  Future<Map<String, dynamic>> upload(String path, Uint8List bytes,
          {required String actingParty,
          required Map<String, dynamic> query,
          void Function(int sent, int total)? onSendProgress,
          required void Function(Map<String, dynamic>) validate}) =>
      _request('POST', path,
          bytes: bytes,
          query: query,
          actingParty: actingParty,
          onSendProgress: onSendProgress,
          validate: validate);
  Future<Uint8List> readProductionRange(String path, {
    required String party, required String variant, required int start, required int end,
    required int size,
  }) async {
    final started = epoch, token = _token;
    if (token == null) throw const AccountError(401, 'AUTHENTICATION_REQUIRED');
    if (partyId != party) throw const AccountError(0, 'CONTEXT_CHANGED');
    try {
      final bytes = await api.readProductionRange(path, token: token, party: party,
          variant: variant, start: start, end: end, size: size);
      _check(started);
      return bytes;
    } on AccountError catch (e) {
      if (e.status == 401 && started == epoch) {
        _clear();
        authNotice = '登录已失效，请重新验证手机号。';
        notifyListeners();
      }
      rethrow;
    }
  }

  Future<({Uint8List bytes, String mediaType})> readHandoverMaterial(String path,
      {required String party, required bool Function() visible}) async {
    final started = epoch, token = _token;
    if (token == null) throw const AccountError(401, 'AUTHENTICATION_REQUIRED');
    void check() {
      _check(started);
      if (partyId != party || !visible()) {
        throw const AccountError(0, 'CONTEXT_CHANGED');
      }
    }
    check();
    try {
      return await api.readHandoverMaterial(path, token: token, party: party, check: check);
    } on AccountError catch (e) {
      if (e.status == 401 && started == epoch) {
        _clear();
        authNotice = '登录已失效，请重新验证手机号。';
        notifyListeners();
      }
      rethrow;
    }
  }

  Future<Uint8List> readBytes(String path,
      {String? actingParty, Map<String, dynamic>? query,
      void Function(String type)? onMediaType}) async {
    final started = _epoch;
    if (_token == null) {
      throw const AccountError(401, 'AUTHENTICATION_REQUIRED');
    }
    try {
      final bytes = await api.readBytes(path,
          token: _token!, party: actingParty, query: query, onMediaType: onMediaType);
      _check(started);
      return bytes;
    } on AccountError catch (e) {
      if (started == _epoch && !phase3RequestPath(path)) {
        final domain = additionalBusinessPrefixes.where(path.startsWith);
        if ([403, 404].contains(e.status) &&
            domain.isNotEmpty &&
            !_publicDirectoryMissing(path, e) &&
            !_scopedContractDenial(path, e)) {
          denyDomain(domain.first);
        } else if (path.startsWith('/api/v1/artists/') &&
            [403, 404].contains(e.status)) {
          denyArtists();
        } else if (path.startsWith('/api/v1/finance/') &&
            [403, 404].contains(e.status)) {
          denyFinance();
        } else if (path.startsWith('/api/v1/gigs/') &&
            [403, 404].contains(e.status)) {
          denyGigs();
        } else if (path.startsWith('/api/v1/projects/') &&
            [403, 404].contains(e.status)) {
          denyProjects();
        } else if (path.startsWith('/api/v1/production/') &&
            [403, 404].contains(e.status)) {
          denyProduction();
        } else if (e.status == 403 && !_scopedContractDenial(path, e)) {
          denySupply();
        }
      }
      if (e.status == 401 && started == _epoch) {
        _clear();
        authNotice = '登录已失效，请重新验证手机号。';
        notifyListeners();
      }
      rethrow;
    }
  }

  Future<void> loadParties(
      {bool more = false, bool retryUnavailable = false}) async {
    if (retryUnavailable) {
      _unavailableParties.clear();
      partyNotice = null;
    }
    if (more && partiesCursor == null) return;
    final ticket = ++_partyRead;
    final wanted = partyId;
    Future<Map<String, dynamic>?> currentPage(
        Map<String, dynamic> query) async {
      try {
        if (query['party_id'] != null) {
          final access = await read('/api/v1/me/parties/${query['party_id']}');
          return {
            'items': [access],
            'next_cursor': null
          };
        }
        return await read('/api/v1/me/parties', query: query);
      } on AccountError catch (e) {
        if (ticket != _partyRead && e.code == 'CONTEXT_CHANGED') return null;
        if ([403, 404].contains(e.status) &&
            partyId == wanted &&
            wanted != null) {
          _unavailableParties.add(wanted);
          _replaceSelected(null);
          parties = parties.where((p) => p['party']['id'] != wanted).toList();
          partyNotice = '原身份已不可用，请核对后选择其他身份。';
          notifyListeners();
        }
        rethrow;
      }
    }

    final result = await currentPage({
      'limit': 20,
      if (more && partiesCursor != null) 'cursor': partiesCursor,
    });
    if (result == null || ticket != _partyRead) return;
    // A stale list may keep returning an inaccessible identity. Only an
    // explicit user refresh retries it; automatic refresh must not loop.
    final rows = maps(result['items'])
        .where((row) => !_unavailableParties.contains(row['party']['id']))
        .toList();
    if (!more && wanted != null) {
      final current = await currentPage({'party_id': wanted, 'limit': 1});
      if (current == null || ticket != _partyRead) return;
      // The explicit identity endpoint supplies current authority, even when
      // a cached list still contains an older membership for this same ID.
      rows.removeWhere((row) => row['party']['id'] == wanted);
      rows.addAll(
          maps(current['items']).where((row) => row['party']['id'] == wanted));
    }
    parties = {
      for (final row in [
        ...(more ? parties : <Map<String, dynamic>>[]),
        ...rows
      ])
        row['party']['id']: row
    }.values.toList();
    partiesCursor = result['next_cursor'] as String?;
    final match = parties.where((row) => row['party']['id'] == partyId);
    if (match.isNotEmpty) {
      _replaceSelected(match.first);
    } else if (wanted != null && !more) {
      _unavailableParties.add(wanted);
      _replaceSelected(null);
      partyNotice = '原身份已不可用，请核对后选择其他身份。';
    }
    if (wanted == null && selected == null && parties.isNotEmpty) {
      _replaceSelected(parties.first);
    }
    notifyListeners();
  }

  void select(Map<String, dynamic> value) {
    if (_authority(value) == _authority(selected)) return;
    partyNotice = null;
    api.clearSupplyOperations();
    _domainDenials.clear();
    artistsAccessDenied = false;
    supplyAccessDenied = false;
    licensingAccessDenied = false;
    tradeAccessDenied = false;
    gigsAccessDenied = false;
    productionAccessDenied = false;
    projectsAccessDenied = false;
    financeAccessDenied = false;
    operationsAccessDenied = false;
    _epoch++;
    operationsTargets.clear();
    selected = value;
    notifyListeners();
  }

  Future<void> refreshParty() async {
    final id = partyId;
    if (id == null) return;
    try {
      final result = await read('/api/v1/me/parties/$id');
      if (result['party']?['id'] != id) {
        throw const AccountError(404, 'PARTY_NOT_FOUND');
      }
      _replaceSelected(result);
      parties =
          parties.map((p) => p['party']['id'] == id ? selected! : p).toList();
      notifyListeners();
    } on AccountError catch (error) {
      if ([403, 404].contains(error.status) && partyId == id) {
        _unavailableParties.add(id);
        partyNotice = '部分身份暂时无法访问，已停止自动重试。可以刷新当前记录，或选择其他身份。';
        _replaceSelected(null);
        parties = parties.where((p) => p['party']['id'] != id).toList();
        notifyListeners();
      }
      rethrow;
    }
  }

  void rememberInvitation(Map<String, dynamic> receipt) {
    sentInvitations
        .removeWhere((r) => r['invitation_id'] == receipt['invitation_id']);
    sentInvitations.insert(0, receipt);
    notifyListeners();
  }

  static List<Map<String, dynamic>> maps(dynamic input) =>
      (input as List).map((e) => Map<String, dynamic>.from(e as Map)).toList();
}
