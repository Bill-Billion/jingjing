import 'dart:math';
import 'dart:typed_data';
import 'package:crypto/crypto.dart';
import 'package:dio/dio.dart';
import '../account/account_api.dart';
import 'phase3_api.dart';
import 'phase3_file.dart';
import 'phase3_platform.dart';
import 'phase3_transfer_recovery.dart';

const phase3PartSize = 8 * 1024 * 1024;
const phase3LegacyProjectLimit = 50 * 1024 * 1024;

class Phase3MediaPolicy {
  const Phase3MediaPolicy(this.target, this.limit, this.types);
  final String target;
  final int limit;
  final Map<String, String> types;
}

const phase3Policies = {
  'ARTIST_PHOTO': Phase3MediaPolicy('ARTIST', 20 * 1024 * 1024, {
    'jpeg': 'image/jpeg',
    'jpg': 'image/jpeg',
    'png': 'image/png',
    'webp': 'image/webp',
    'heic': 'image/heic',
    'heif': 'image/heif',
  }),
  'ARTIST_VOICE': Phase3MediaPolicy('ARTIST', 25 * 1024 * 1024, {
    'mp3': 'audio/mpeg',
    'wav': 'audio/wav',
    'm4a': 'audio/x-m4a',
  }),
  'ARTIST_CARD':
      Phase3MediaPolicy('ARTIST', 20 * 1024 * 1024, {'pdf': 'application/pdf'}),
  'ARTIST_SHOWREEL':
      Phase3MediaPolicy('ARTIST', 200000000, {'mp4': 'video/mp4'}),
  'AUDITION_VIDEO':
      Phase3MediaPolicy('ARTIST', 200000000, {'mp4': 'video/mp4'}),
  'PROJECT_PREVIEW':
      Phase3MediaPolicy('PRODUCTION', 500000000, {'mp4': 'video/mp4'}),
  'PROJECT_FINAL':
      Phase3MediaPolicy('PRODUCTION', 2000000000, {'mp4': 'video/mp4'}),
  'PROJECT_DOCUMENT': Phase3MediaPolicy('PRODUCTION', 20 * 1024 * 1024, {
    'txt': 'text/plain',
    'pdf': 'application/pdf',
    'docx':
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  }),
};

int phase3PartLength(int size, int number) {
  if (number < 1 || (number - 1) * phase3PartSize >= size) {
    throw const AccountError(400, 'INVALID_PART_NUMBER');
  }
  return min(phase3PartSize, size - (number - 1) * phase3PartSize);
}

({Uri uri, Map<String, String> headers}) signedPhase3Part(
    Map<String, dynamic> part, int number, int size,
    {DateTime? now}) {
  final uri = Uri.tryParse('${part['url']}');
  final expiry = DateTime.tryParse('${part['expires_at']}');
  if (uri == null ||
      uri.scheme != 'https' ||
      !uri.hasAuthority ||
      uri.host.isEmpty ||
      uri.userInfo.isNotEmpty ||
      uri.hasFragment ||
      expiry == null ||
      !expiry.isAfter(now ?? DateTime.now()) ||
      part['method'] != 'PUT' ||
      part['part_number'] != number) {
    throw const AccountError(409, 'INVALID_PART_AUTHORIZATION');
  }
  final headers = <String, String>{};
  for (final entry in phase3Map(part['headers']).entries) {
    final key = entry.key.toLowerCase();
    final value = entry.value;
    if (value is! String) {
      throw const AccountError(409, 'INVALID_PART_AUTHORIZATION');
    }
    if (key == 'content-length') {
      if (value != '$size') {
        throw const AccountError(409, 'INVALID_PART_LENGTH');
      }
    } else if (RegExp(r'^(?:content-type|content-md5|x-oss-[a-z0-9-]+)$')
        .hasMatch(key)) {
      headers[entry.key] = value;
    } else {
      throw const AccountError(409, 'INVALID_PART_AUTHORIZATION');
    }
  }
  return (uri: uri, headers: headers);
}

class _DigestSink implements Sink<Digest> {
  Digest? result;
  @override
  void add(Digest data) => result = data;
  @override
  void close() {}
}

Future<String> phase3Digest(
    Phase3File file, void Function() check, void Function(int) progress,
    {void Function(int, Digest)? onPart}) async {
  final digest = _DigestSink();
  final sink = sha256.startChunkedConversion(digest);
  for (var offset = 0; offset < file.size; offset += phase3PartSize) {
    check();
    final end = min(file.size, offset + phase3PartSize);
    final bytes = await file.read(offset, end);
    check();
    if (bytes.length != end - offset) {
      throw const AccountError(409, 'FILE_CHANGED');
    }
    sink.add(bytes);
    onPart?.call(offset ~/ phase3PartSize + 1, sha256.convert(bytes));
    progress(end);
  }
  sink.close();
  return digest.result.toString();
}

typedef Phase3PartPut = Future<void> Function(
    Uri, Map<String, String>, Uint8List, CancelToken, void Function(int));

class Phase3Transfer {
  Phase3Transfer(this.api, this.purpose, this.target, this.file,
      {this.recovery = const Phase3RecoveryStore(),
      this.putPart = putPhase3Part}) {
    phase3Id(target);
    policy = phase3Policies[purpose]!;
    media = policy.types[file.name.split('.').last.toLowerCase()] ?? '';
    if (file.size <= 0 || file.size > policy.limit || media.isEmpty) {
      throw const AccountError(400, 'FILE_TYPE_OR_SIZE_UNSUPPORTED');
    }
  }

  final Phase3Api api;
  final String purpose, target;
  final Phase3File file;
  final Phase3RecoveryStore recovery;
  final Phase3PartPut putPart;
  late final Phase3MediaPolicy policy;
  late final String media;
  String? _digest;
  final _partDigests = <int, Digest>{};
  TransferCheckpoint? _checkpoint;
  Map<String, dynamic>? state;
  String? get status => state?['status'] as String?;
  bool get cancelling => _checkpoint?.cancel != null;
  bool get cancellable => cancelling || _mayCancel(state, _checkpoint?.finish);

  bool _mayCancel(Map<String, dynamic>? row, TransferOperation? finish) {
    final status = row?['status'];
    if (row?['reason_code'] == 'TRANSFER_COMPLETION_UNKNOWN' ||
        !const {
          'WAITING_SERVICE',
          'UPLOADING',
          'UNKNOWN',
          'FAILED',
          'CANCELLED'
        }.contains(status)) {
      return false;
    }
    return finish == null ||
        status == 'FAILED' ||
        status == 'UPLOADING' &&
            (phase3Version(row!) > finish.version ||
                (DateTime.tryParse('${row['expires_at']}')
                        ?.isAfter(DateTime.now()) ==
                    false));
  }

  Future<void> run(CancelToken token, void Function(int, bool) progress,
      {bool cancel = false}) async {
    void check() {
      api.check();
      if (token.isCancelled) throw StateError('paused');
    }

    check();
    _digest ??= await phase3Digest(
        file, check, (bytes) => progress(bytes, true),
        onPart: (number, digest) => _partDigests[number] = digest);
    await recovery.run(
      endpoint: api.transferEndpoint,
      account: phase3Id(api.account),
      party: phase3Id(api.party),
      target: target,
      purpose: purpose,
      size: file.size,
      digest: _digest!,
      media: media,
      check: check,
      work: (saved, save) async {
        if (cancel && saved?.id == null) {
          throw const AccountError(409, 'TRANSFER_NOT_RECOVERED');
        }
        var row = saved ?? TransferCheckpoint(phase3Key());
        _checkpoint = row;
        Future<void> persist(TransferCheckpoint next) async {
          await save(next);
          row = _checkpoint = next;
        }

        String path() => '${Phase3Api.transfers}/${phase3Id(row.id)}';
        Future<Map<String, dynamic>> post(Phase3Command command) {
          check();
          return api.write(command, cancelToken: token);
        }

        Map<String, dynamic> observe(Map<String, dynamic> value) {
          check();
          final id = phase3Id(value['id']);
          phase3Version(value);
          if (row.id != null && row.id != id) {
            throw const AccountError(200, 'INVALID_TRANSFER_RECEIPT');
          }
          if (value['status'] == 'COMPLETE') {
            final result = phase3Map(value['file']);
            phase3Id(result['record_id']);
            if (result['target_kind'] != policy.target ||
                result['integrity'] != 'VERIFIED') {
              throw const AccountError(200, 'INVALID_TRANSFER_RECEIPT');
            }
          }
          return state = value;
        }

        Future<void> read() async {
          observe(await api.read(path(), cancelToken: token));
        }

        if (row.id != null) await read();
        if (row.id == null ||
            status == 'WAITING_SERVICE' && !cancel && row.cancel == null) {
          await persist(row);
          final started = observe(await post(Phase3Command(
              Phase3Api.transfers,
              'POST',
              {
                'target_kind': policy.target,
                'target_id': target,
                'purpose': purpose,
                'media_type': media,
                'byte_size': file.size,
                'content_sha256': _digest,
              },
              key: row.startKey)));
          if (row.id == null) {
            await persist(
                TransferCheckpoint(row.startKey, id: phase3Id(started['id'])));
          }
          if (status == 'UPLOADING') await read();
        }
        final current = state!;
        final version = phase3Version(current);
        final reason = current['reason_code'];
        if (status == 'COMPLETE') return;
        if (status == 'CANCELLED' && reason != 'TRANSFER_ABORT_PENDING') {
          await save(null);
          return;
        }
        if (row.cancel != null || cancel) {
          if (!_mayCancel(current, row.finish)) return;
          final previous = row.cancel;
          final operation = previous != null &&
                  (previous.version == version || status == 'CANCELLED')
              ? previous
              : cancel && status != 'CANCELLED'
                  ? newTransferOperation(version)
                  : null;
          if (operation == null) {
            throw const AccountError(409, 'TRANSFER_CANCEL_VERSION_CHANGED');
          }
          await persist(
              TransferCheckpoint(row.startKey, id: row.id, cancel: operation));
          final result = observe(await post(Phase3Command(
              '${path()}/cancel', 'POST', {},
              key: operation.key, version: operation.version)));
          if (status == 'CANCELLED' &&
              result['reason_code'] != 'TRANSFER_ABORT_PENDING') {
            await save(null);
          }
          return;
        }

        Future<void> finish(TransferOperation operation) async {
          observe(await post(Phase3Command('${path()}/complete', 'POST', {},
              key: operation.key, version: operation.version)));
        }

        if (status == 'VERIFYING' || reason == 'TRANSFER_COMPLETION_UNKNOWN') {
          final operation = row.finish;
          if (operation == null) {
            throw const AccountError(
                409, 'TRANSFER_ORIGINAL_COMPLETION_REQUIRED');
          }
          await finish(operation);
          return;
        }
        if (status != 'UPLOADING') return;
        final expiry = DateTime.tryParse('${current['expires_at']}');
        if (current['part_size'] != phase3PartSize ||
            expiry == null ||
            !expiry.isAfter(DateTime.now())) {
          throw const AccountError(409, 'INVALID_OR_EXPIRED_TRANSFER');
        }

        final received = <int>{};
        var sent = 0;
        for (final item in current['received_parts'] as List) {
          final part = phase3Map(item), number = part['part_number'];
          if (number is! int ||
              !received.add(number) ||
              part['byte_size'] != phase3PartLength(file.size, number)) {
            throw const AccountError(409, 'INVALID_STORED_PART');
          }
          sent += part['byte_size'] as int;
        }
        progress(sent, false);
        final count = (file.size + phase3PartSize - 1) ~/ phase3PartSize;
        for (var number = 1; number <= count; number++) {
          check();
          if (received.contains(number)) continue;
          final length = phase3PartLength(file.size, number);
          final offset = (number - 1) * phase3PartSize;
          final data = await file.read(offset, offset + length);
          if (data.length != length ||
              sha256.convert(data) != _partDigests[number]) {
            throw const AccountError(409, 'FILE_CHANGED');
          }
          final signed = signedPhase3Part(
              await post(Phase3Command(
                  '${path()}/parts', 'POST', {'part_number': number},
                  version: version)),
              number,
              length);
          check();
          await putPart(signed.uri, signed.headers, data, token, (bytes) {
            if (api.current && !token.isCancelled)
              progress(sent + bytes, false);
          });
          check();
          sent += length;
          progress(sent, false);
        }
        final previous = row.finish;
        final operation = previous?.version == version
            ? previous!
            : newTransferOperation(version);
        await persist(
            TransferCheckpoint(row.startKey, id: row.id, finish: operation));
        await finish(operation);
      },
    );
  }
}
