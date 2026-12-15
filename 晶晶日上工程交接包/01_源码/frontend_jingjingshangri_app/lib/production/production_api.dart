import 'dart:math';
import 'dart:typed_data';
import 'package:crypto/crypto.dart';
import '../account/account_api.dart';
import '../account/account_session.dart';
import '../contracts/contract_api.dart';
import 'production_models.dart';
import 'private_video.dart';

class ProductionPage {
  const ProductionPage(this.items, this.nextCursor);
  final List<ProductionRecord> items;
  final String? nextCursor;
}

class ProductionContent {
  const ProductionContent(this.bytes, this.mediaType);
  final Uint8List bytes;
  final String mediaType;
}

class ProductionApi {
  ProductionApi(this.session);
  final AccountSession session;
  String participant() {
    if (!session.isLoggedIn) {
      throw const AccountError(401, 'AUTHENTICATION_REQUIRED');
    }
    if (session.partyId == null ||
        session.productionAccessDenied ||
        session.selected?['membership']?['current_status'] != 'ACTIVE' ||
        ['SUSPENDED', 'CLOSED'].contains(session.party?['current_status'])) {
      throw const AccountError(403, 'PRODUCTION_PARTY_FORBIDDEN');
    }
    return session.partyId!;
  }

  void check(int epoch, String party) {
    if (epoch != session.epoch || party != participant()) {
      throw const AccountError(0, 'CONTEXT_CHANGED');
    }
  }

  void projectScope(ProductionRecord record, String party) {
    if (record.kind != 'PROJECT') return;
    productionRequire([
          record.data['buyer_party_id'],
          record.data['merchant_party_id'],
          record.data['producer_party_id']
        ].contains(party) &&
        (session.isOwner ||
            record.data['assignee_account_id'] == session.account?['id']));
  }

  Future<ProductionRecord> record(String id, {String? kind}) async {
    if (!isContractId(id)) throw const AccountError(400, 'INVALID_ID');
    final p = participant(), epoch = session.epoch;
    final raw =
        await session.read('/api/v1/production/records/$id', actingParty: p);
    check(epoch, p);
    final record = ProductionRecord.parse(raw, id: id, kind: kind);
    projectScope(record, p);
    return record;
  }

  Future<ProductionPage> page(
      {String? projectId, String? kind, String? cursor}) async {
    if (projectId != null && !isContractId(projectId)) {
      throw const AccountError(400, 'INVALID_ID');
    }
    final p = participant(), epoch = session.epoch;
    final raw = await session.read(
        projectId == null
            ? '/api/v1/production/projects'
            : '/api/v1/production/projects/$projectId/records',
        actingParty: p,
        query: {
          'limit': 20,
          if (kind != null) 'kind': kind,
          if (cursor != null) 'cursor': cursor
        });
    check(epoch, p);
    productionRequire(raw.length == 2 &&
        raw['items'] is List &&
        raw['items'].length <= 100 &&
        (raw['next_cursor'] == null || isContractId('${raw['next_cursor']}')) &&
        (raw['next_cursor'] == null || raw['next_cursor'] != cursor));
    final rows = (raw['items'] as List)
        .map((r) => ProductionRecord.parse(r,
            kind: projectId == null ? 'PROJECT' : kind, projectId: projectId))
        .toList();
    productionRequire(rows.map((r) => r.id).toSet().length == rows.length);
    for (final record in rows) {
      projectScope(record, p);
    }
    return ProductionPage(rows, raw['next_cursor']);
  }

  Future<List<ProductionRecord>> all({String? projectId, String? kind}) async {
    // Keep the entire traversal within its starting identity, not just each page.
    final p = participant(), epoch = session.epoch;
    final rows = <String, ProductionRecord>{}, seen = <String>{};
    String? cursor;
    do {
      check(epoch, p);
      final result =
          await page(projectId: projectId, kind: kind, cursor: cursor);
      check(epoch, p);
      for (final row in result.items) {
        final previous = rows[row.id];
        if (previous == null || row.version > previous.version) {
          rows[row.id] = row;
        }
      }
      cursor = result.nextCursor;
      if (cursor != null) productionRequire(seen.add(cursor));
    } while (cursor != null);
    return rows.values.toList();
  }

  Map<String, dynamic>? pending(String path) =>
      session.pending('POST', path, actingParty: participant());
  Future<ProductionRecord> _feedback(
      String path, Map<String, dynamic> body, int version) async {
    final p = participant(), epoch = session.epoch;
    final raw = await session.write('POST', path,
        actingParty: p,
        body: body,
        version: version,
        validate: (r) => ProductionRecord.parse(r, kind: 'FEEDBACK'));
    check(epoch, p);
    return ProductionRecord.parse(raw, kind: 'FEEDBACK');
  }

  Future<ProductionRecord> feedback(
      ProductionRecord version,
      ProductionRecord project,
      String decision,
      String note,
      Map<String, bool>? checklist,
      {String? changeKind}) {
    if (!session.isOwner || !project.buyer(participant())) {
      throw const AccountError(403, 'PRODUCTION_BUYER_REQUIRED');
    }
    if (version.kind != 'VERSION' ||
        version.projectId != project.id ||
        version.status != 'APPROVED' ||
        !version.current(project) ||
        version.accepted(project)) {
      throw const AccountError(409, 'CURRENT_APPROVED_VERSION_REQUIRED');
    }
    if (!['ACCEPT', 'REQUEST_CHANGES'].contains(decision) ||
        note.trim().isEmpty ||
        note.length > 4000) {
      throw const AccountError(400, 'INVALID_FEEDBACK');
    }
    if (decision == 'ACCEPT' &&
        (checklist == null ||
            checklist.length != productionCheckNames(version.stage).length ||
            productionCheckNames(version.stage)
                .any((k) => checklist[k] != true))) {
      throw const AccountError(400, 'ACCEPTANCE_CHECKS_INCOMPLETE');
    }
    final customized =
        project.data['specification']['customization_delivery'] != null;
    if (customized &&
        decision == 'REQUEST_CHANGES' &&
        !['PLATFORM_CORRECTION', 'CREATIVE_CHANGE'].contains(changeKind)) {
      throw const AccountError(400, 'CUSTOMIZATION_CHANGE_KIND_REQUIRED');
    }
    if (decision == 'REQUEST_CHANGES' &&
        (checklist != null ||
            !customized &&
                project.data['change_requests'] >=
                    project.data['specification']['revision_limit'])) {
      throw const AccountError(409, 'REVISION_LIMIT_REACHED');
    }
    return _feedback(
        '/api/v1/production/versions/${version.id}/feedback',
        {
          'decision': decision,
          'note': note.trim(),
          'checklist': checklist,
          if (customized)
            'change_kind': decision == 'REQUEST_CHANGES' ? changeKind : null
        },
        version.version);
  }

  Future<ProductionRecord> retry(String path) async {
    final op = pending(path);
    if (op == null) throw const AccountError(409, 'NO_PENDING_OPERATION');
    final target = await record(path.split('/')[5], kind: 'VERSION');
    if (op['resultId'] != null) await record(op['resultId'], kind: 'FEEDBACK');
    if (target.projectId != null) {
      await all(projectId: target.projectId, kind: 'FEEDBACK');
    }
    // Replaying the same key is required even when GET finds a recorded result.
    return _feedback(path, productionMap(op['body']), op['version'] as int);
  }

  Future<ProductionRecord> _contentFile(ProductionRecord version, String variant) async {
    if (version.kind != 'VERSION' || !['preview', 'final'].contains(variant)) {
      throw const AccountError(400, 'INVALID_VARIANT');
    }
    final fresh = await record(version.id, kind: 'VERSION');
    final file = await record(
        fresh.data[variant == 'preview' ? 'preview_file_id' : 'file_id'],
        kind: 'FILE');
    productionRequire(file.projectId == fresh.projectId &&
        file.orderId == fresh.orderId &&
        file.status == 'READY' &&
        file.data['media_type'] == (fresh.stage == 'SCRIPT' ? 'text/plain' : 'video/mp4'));
    return file;
  }

  Future<ProductionContent> content(ProductionRecord version,
      {String variant = 'preview'}) async {
    final p = participant(), epoch = session.epoch;
    final file = await _contentFile(version, variant);
    if (file.data['phase3_transfer_id'] != null && file.data['media_type'] == 'video/mp4') {
      throw const AccountError(409, 'PRIVATE_STREAM_REQUIRED');
    }
    return _contentBytes(version, file, variant, epoch, p);
  }

  Future<ProductionContent> _contentBytes(ProductionRecord version, ProductionRecord file,
      String variant, int epoch, String party) async {
    final bytes = await session.readBytes(
        '/api/v1/production/versions/${version.id}/content',
        actingParty: party, query: {'variant': variant, if (file.data['phase3_transfer_id'] != null) 'phase3_text': true});
    check(epoch, party);
    if (bytes.length != file.data['byte_size'] ||
        sha256.convert(bytes).toString() != file.data['content_sha256']) {
      throw const AccountError(503, 'PRIVATE_CONTENT_MISMATCH');
    }
    return ProductionContent(bytes, file.data['media_type']);
  }

  Future<PrivateVideo> movie(ProductionRecord version, {
    String variant = 'preview',
    required bool Function() visible,
    void Function(int, int)? onProgress,
  }) async {
    final party = participant(), epoch = session.epoch;
    void verify() {
      check(epoch, party);
      if (!visible()) throw const AccountError(0, 'CONTEXT_CHANGED');
    }
    final file = await _contentFile(version, variant);
    verify();
    if (file.data['phase3_transfer_id'] == null) {
      final content = await _contentBytes(version, file, variant, epoch, party);
      verify();
      return PrivateVideo.create(content.bytes);
    }
    return _stageMovie(version, file, variant, party, verify, onProgress);
  }

  Future<bool> saveFinalMovie(ProductionRecord version,
      {required bool Function() visible}) async {
    final party = participant(), epoch = session.epoch;
    void verify() {
      check(epoch, party);
      if (!visible()) throw const AccountError(0, 'CONTEXT_CHANGED');
    }

    final file = await _contentFile(version, 'final');
    verify();
    productionRequire(file.data['media_type'] == 'video/mp4');
    final name = '${version.id}.mp4';
    if (file.data['phase3_transfer_id'] == null) {
      final content = await _contentBytes(version, file, 'final', epoch, party);
      final saved = await PrivateVideo.saveBytes(name, content.bytes, verify);
      verify();
      return saved;
    }
    final staged = await _stageMovie(version, file, 'final', party, verify, null);
    try {
      final saved = await staged.save(name, verify);
      verify();
      return saved;
    } finally {
      await staged.dispose();
    }
  }

  Future<PrivateVideo> _stageMovie(ProductionRecord version,
      ProductionRecord file, String variant, String party,
      void Function() verify, void Function(int, int)? onProgress) {
    final size = file.data['byte_size'] as int;
    Stream<Uint8List> chunks() async* {
      final digest = _MediaDigest();
      final sink = sha256.startChunkedConversion(digest);
      const length = 8 * 1024 * 1024;
      for (var start = 0; start < size; start += length) {
        verify();
        final end = min(start + length, size) - 1;
        final bytes = await session.readProductionRange(
          '/api/v1/production/versions/${version.id}/content', party: party,
          variant: variant, start: start, end: end, size: size,
        );
        verify();
        sink.add(bytes);
        yield bytes;
        onProgress?.call(end + 1, size);
      }
      sink.close();
      if (digest.value.toString() != file.data['content_sha256']) {
        throw const AccountError(503, 'PRIVATE_CONTENT_MISMATCH');
      }
      verify();
    }
    return PrivateVideo.stage(chunks());
  }

  Future<Map<String, dynamic>> readiness(String projectId) async {
    final p = participant(), epoch = session.epoch;
    final raw = await session.read(
        '/api/v1/production/projects/$projectId/generation-readiness',
        actingParty: p);
    check(epoch, p);
    productionRequire(
        ['NOT_ENABLED', 'SERVICE_READY'].contains(raw['current_status']) &&
            raw['provider_code'] is String &&
            raw['config_revision'] is String &&
            ['SANDBOX', 'PRODUCTION'].contains(raw['environment']));
    return raw;
  }
}

class _MediaDigest implements Sink<Digest> {
  Digest? value;
  @override
  void add(Digest data) => value = data;
  @override
  void close() {}
}
