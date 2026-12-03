import 'dart:io';

import 'package:path_provider/path_provider.dart';

import '../account/account_api.dart';

final _active = <String>{};

Future<void> withPhase3RecoveryLock(
    String key, Future<void> Function() work) async {
  if (!_active.add(key)) {
    throw const AccountError(409, 'TRANSFER_ACTIVE_LOCALLY');
  }
  try {
    await work();
  } finally {
    _active.remove(key);
  }
}

Future<File> _journalFile(String key) async {
  final support = await getApplicationSupportDirectory();
  final journal = Directory('${support.path}/pm04_multipart_recovery');
  await journal.create(recursive: true);
  return File('${journal.path}/$key.json');
}

Future<String?> readPhase3Recovery(String key) async {
  final file = await _journalFile(key);
  return await file.exists() ? file.readAsString() : null;
}

Future<void> writePhase3Recovery(String key, String? value) async {
  final file = await _journalFile(key);
  if (value == null) {
    if (await file.exists()) await file.delete();
    return;
  }
  // Flush the new checkpoint before replacing the previous one. Network writes
  // are only issued after this replacement succeeds.
  final pending = File('${file.path}.next');
  await pending.writeAsString(value, flush: true);
  await pending.rename(file.path);
}
