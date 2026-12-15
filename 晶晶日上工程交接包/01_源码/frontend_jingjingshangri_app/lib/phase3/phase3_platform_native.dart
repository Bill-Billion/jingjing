import 'dart:io';
import 'dart:typed_data';
import 'package:dio/dio.dart';
import 'package:file_picker/file_picker.dart';
import 'phase3_file.dart';

Future<Phase3File?> pickPhase3File(List<String> extensions) async {
  final result = await FilePicker.pickFiles(
      type: FileType.custom, allowedExtensions: extensions, withData: false);
  final picked = result?.files.single;
  if (picked == null || picked.path == null) return null;
  final file = File(picked.path!);
  return Phase3File(picked.name, picked.size, (start, end) async {
    final handle = await file.open();
    try {
      await handle.setPosition(start);
      return await handle.read(end - start);
    } finally {
      await handle.close();
    }
  });
}

Future<void> putPhase3Part(Uri uri, Map<String, String> headers, Uint8List data,
    CancelToken cancel, void Function(int) progress) async {
  final storage = Dio(BaseOptions(
    followRedirects: false,
    connectTimeout: const Duration(seconds: 20),
    receiveTimeout: const Duration(minutes: 2),
    sendTimeout: const Duration(minutes: 2),
  ));
  try {
    await storage.putUri<void>(uri,
        data: Stream<List<int>>.value(data),
        options: Options(headers: {
          ...headers,
          Headers.contentLengthHeader: data.length.toString(),
        }),
        cancelToken: cancel,
        onSendProgress: (sent, _) => progress(sent));
  } finally {
    storage.close(force: true);
  }
}
