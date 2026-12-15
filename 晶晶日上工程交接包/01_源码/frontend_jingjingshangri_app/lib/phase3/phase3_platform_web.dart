import 'dart:async';
import 'dart:js_interop';
import 'dart:typed_data';
import 'package:dio/dio.dart';
import 'package:web/web.dart' as web;
import 'phase3_file.dart';

Future<Phase3File?> pickPhase3File(List<String> extensions) async {
  final result = Completer<web.File?>();
  final input = web.HTMLInputElement()
    ..type = 'file'
    ..accept = extensions.map((x) => '.$x').join(',')
    ..style.display = 'none';
  input.onchange = ((web.Event _) {
    if (!result.isCompleted) result.complete(input.files?.item(0));
  }).toJS;
  input.addEventListener(
      'cancel',
      ((web.Event _) {
        if (!result.isCompleted) result.complete(null);
      }).toJS);
  web.document.body?.append(input);
  try {
    input.click();
    final picked = await result.future;
    if (picked == null) return null;
    return Phase3File(picked.name, picked.size, (start, end) async {
      final buffer = await picked.slice(start, end).arrayBuffer().toDart;
      return buffer.toDart.asUint8List();
    });
  } finally {
    input.remove();
  }
}

Future<void> putPhase3Part(Uri uri, Map<String, String> headers, Uint8List data,
    CancelToken cancel, void Function(int) progress) async {
  if (cancel.isCancelled) throw StateError('paused');
  final result = Completer<void>();
  final xhr = web.XMLHttpRequest()
    ..open('PUT', uri.toString())
    ..timeout = 120000
    ..withCredentials = false;
  for (final header in headers.entries) {
    xhr.setRequestHeader(header.key, header.value);
  }
  void failed(web.Event _) {
    if (!result.isCompleted) {
      result.completeError(StateError('storage PUT unresolved'));
    }
  }

  xhr.onerror = failed.toJS;
  xhr.onabort = failed.toJS;
  xhr.ontimeout = failed.toJS;
  xhr.onload = ((web.Event event) {
    if (xhr.status < 200 || xhr.status >= 300) {
      failed(event);
    } else if (!result.isCompleted) {
      result.complete();
    }
  }).toJS;
  xhr.upload.onprogress = ((web.ProgressEvent event) {
    if (event.lengthComputable && event.total == data.length) {
      progress(event.loaded);
    }
  }).toJS;
  web.XMLHttpRequest? active = xhr;
  unawaited(cancel.whenCancel.then((_) => active?.abort()));
  try {
    xhr.send(data.toJS);
    await result.future;
  } finally {
    active = null;
    xhr.upload.onprogress = null;
    xhr.onerror = xhr.onabort = xhr.ontimeout = xhr.onload = null;
  }
}
