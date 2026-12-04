import 'dart:convert';

import 'package:crypto/crypto.dart';

import '../account/account_api.dart';
import 'phase3_api.dart';
import 'phase3_recovery_storage.dart';

typedef TransferOperation = ({String key, int version});
TransferOperation newTransferOperation(int version) =>
    (key: phase3Key(), version: version);

String _fingerprint(List<Object?> fields) =>
    sha256.convert(utf8.encode(jsonEncode(fields))).toString();

class TransferCheckpoint {
  const TransferCheckpoint(this.startKey, {this.id, this.finish, this.cancel});

  final String startKey;
  final String? id;
  final TransferOperation? finish, cancel;

  static final _keyPattern = RegExp(r'^app-[a-f0-9]{48}$');

  static String _readKey(Object? key) {
    if (key is! String || !_keyPattern.hasMatch(key)) {
      throw const FormatException('Invalid operation key');
    }
    return key;
  }

  static TransferOperation? _readOperation(Object? value) {
    if (value == null) return null;
    final row = phase3Map(value);
    return (key: _readKey(row['key']), version: phase3Version(row));
  }

  factory TransferCheckpoint.decode(String raw, String mediaKey) {
    final row = phase3Map(jsonDecode(raw));
    final id = row['id'] == null ? null : phase3Id(row['id']);
    final finish = _readOperation(row['finish']);
    final cancel = _readOperation(row['cancel']);
    if (row['mediaKey'] != mediaKey ||
        id == null && (finish != null || cancel != null) ||
        finish != null && cancel != null) {
      throw const FormatException('Invalid transfer checkpoint');
    }
    return TransferCheckpoint(_readKey(row['startKey']),
        id: id, finish: finish, cancel: cancel);
  }

  String encode(String mediaKey) {
    Map<String, Object> operation(TransferOperation value) =>
        {'key': value.key, 'object_version': value.version};
    return jsonEncode({
      'startKey': startKey,
      'mediaKey': mediaKey,
      if (id != null) 'id': id,
      if (finish != null) 'finish': operation(finish!),
      if (cancel != null) 'cancel': operation(cancel!),
    });
  }
}

class Phase3RecoveryStore {
  const Phase3RecoveryStore({
    this.read = readPhase3Recovery,
    this.write = writePhase3Recovery,
  });

  final Future<String?> Function(String) read;
  final Future<void> Function(String, String?) write;

  Future<void> run({
    required String endpoint,
    required String account,
    required String party,
    required String target,
    required String purpose,
    required int size,
    required String digest,
    required String media,
    required void Function() check,
    required Future<void> Function(
            TransferCheckpoint?, Future<void> Function(TransferCheckpoint?))
        work,
  }) async {
    final key = 'pm04.multipart.flutter.v1.${_fingerprint([
          endpoint,
          account,
          party,
          target,
          purpose,
          size,
          digest
        ])}';
    final mediaKey = _fingerprint([media]);
    await withPhase3RecoveryLock(key, () async {
      check();
      final TransferCheckpoint? row;
      try {
        final raw = await read(key);
        row = raw == null ? null : TransferCheckpoint.decode(raw, mediaKey);
      } catch (_) {
        throw const AccountError(0, 'TRANSFER_RECOVERY_READ_FAILED');
      }
      check();
      await work(row, (next) async {
        check();
        try {
          await write(key, next?.encode(mediaKey));
        } catch (_) {
          throw const AccountError(0, 'TRANSFER_RECOVERY_WRITE_FAILED');
        }
        check();
      });
    });
  }
}
