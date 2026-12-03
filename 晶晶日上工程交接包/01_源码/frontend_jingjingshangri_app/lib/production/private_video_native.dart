import 'dart:io';
import 'package:file_picker/file_picker.dart';
import 'package:flutter/services.dart';
import 'package:video_player/video_player.dart';

class PrivateVideo {
  PrivateVideo._(this.file, this.directory, {this.inlineBytes});
  final Uint8List? inlineBytes;
  final File file;
  final Directory directory;
  late final VideoPlayerController controller =
      VideoPlayerController.file(file);
  static const _documents = MethodChannel('jingjingshangri/private_document');

  static Future<PrivateVideo> create(Uint8List bytes,
      {String mediaType = 'video/mp4'}) {
    return stage(Stream.value(bytes), mediaType: mediaType, inlineBytes: bytes);
  }

  static Future<PrivateVideo> stage(Stream<Uint8List> chunks,
      {String mediaType = 'video/mp4', Uint8List? inlineBytes}) async {
    final extension = const {
      'video/mp4': 'mp4',
      'audio/mpeg': 'mp3',
      'audio/wav': 'wav',
      'audio/mp4': 'm4a',
      'audio/x-m4a': 'm4a',
    }[mediaType];
    if (extension == null) throw ArgumentError.value(mediaType, 'mediaType');
    final directory =
        await Directory.systemTemp.createTemp('jingjing-private-preview-');
    final file = File('${directory.path}/preview.$extension');
    try {
      final output = file.openWrite();
      try {
        await output.addStream(chunks);
      } finally {
        await output.close();
      }
      return PrivateVideo._(file, directory, inlineBytes: inlineBytes);
    } catch (_) {
      await directory.delete(recursive: true);
      rethrow;
    }
  }

  Future<bool> save(String name, void Function() check) async {
    if (inlineBytes case final data?) {
      check();
      return await FilePicker.saveFile(fileName: name, bytes: data) != null;
    }
    if (Platform.isAndroid) {
      final selected =
          await _documents.invokeMethod<bool>('choose', {'name': name});
      if (selected != true) return false;
      try {
        check();
        return await _documents
                .invokeMethod<bool>('copy', {'path': file.path}) ==
            true;
      } finally {
        await _documents.invokeMethod<void>('forget');
      }
    }
    if (Platform.isIOS) {
      if (await file.length() > 50 * 1024 * 1024) {
        throw UnsupportedError('此端无法保存超出原缓冲上限的文件。');
      }
      check();
      final data = await file.readAsBytes();
      check();
      return await FilePicker.saveFile(fileName: name, bytes: data) != null;
    }
    final target = await FilePicker.saveFile(fileName: name);
    if (target == null) return false;
    check();
    await file.copy(target);
    return true;
  }

  Future<void> dispose() async {
    try {
      await controller.dispose();
    } finally {
      if (await directory.exists()) await directory.delete(recursive: true);
    }
  }
}
