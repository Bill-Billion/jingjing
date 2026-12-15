import 'dart:js_interop';
import 'dart:js_interop_unsafe';

import 'package:web/web.dart' as web;

import '../account/account_api.dart';

Future<void> withPhase3RecoveryLock(
    String key, Future<void> Function() work) async {
  final navigator = web.window.navigator;
  if (!navigator.hasProperty('locks'.toJS).toDart) {
    throw const AccountError(0, 'TRANSFER_LOCK_UNAVAILABLE');
  }
  Object? failure;
  StackTrace? trace;
  final callback = ((web.Lock? lock) {
    return (() async {
      try {
        if (lock == null) {
          throw const AccountError(409, 'TRANSFER_ACTIVE_LOCALLY');
        }
        await work();
      } catch (error, stack) {
        failure = error;
        trace = stack;
      }
      return null as JSAny?;
    })()
        .toJS;
  }).toJS;
  await navigator.locks
      .request(key, web.LockOptions(ifAvailable: true), callback)
      .toDart;
  if (failure != null) Error.throwWithStackTrace(failure!, trace!);
}

Future<String?> readPhase3Recovery(String key) async =>
    web.window.localStorage.getItem(key);

Future<void> writePhase3Recovery(String key, String? value) async {
  final storage = web.window.localStorage;
  if (value == null) {
    storage.removeItem(key);
  } else {
    storage.setItem(key, value);
  }
}
