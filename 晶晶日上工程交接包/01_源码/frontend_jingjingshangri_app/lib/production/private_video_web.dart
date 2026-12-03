import 'dart:js_interop';
import 'dart:js_interop_unsafe';
import 'dart:typed_data';
import 'package:video_player/video_player.dart';
import 'package:web/web.dart' as web;

class PrivateVideo {
  PrivateVideo._(this.url, {this.remove});
  final String url;
  final Future<void> Function()? remove;
  late final VideoPlayerController controller =
      VideoPlayerController.networkUrl(Uri.parse(url));

  static Future<PrivateVideo> create(Uint8List bytes,
      {String mediaType = 'video/mp4'}) async {
    if (!['video/mp4', 'audio/mpeg', 'audio/wav', 'audio/mp4', 'audio/x-m4a']
        .contains(mediaType)) {
      throw ArgumentError.value(mediaType, 'mediaType');
    }
    return PrivateVideo._(_bytesUrl(bytes, mediaType));
  }

  static String _bytesUrl(Uint8List bytes, String mediaType) =>
      web.URL.createObjectURL(
          web.Blob([bytes.toJS].toJS, web.BlobPropertyBag(type: mediaType)));

  static Future<bool> saveBytes(String name, Uint8List bytes, void Function() check) async {
    final url = _bytesUrl(bytes, 'video/mp4');
    try {
      return await _saveUrl(url, name, check);
    } finally {
      web.URL.revokeObjectURL(url);
    }
  }

  static Future<PrivateVideo> stage(Stream<Uint8List> chunks) async {
    final storage = web.window.navigator.storage;
    if (!storage.hasProperty('getDirectory'.toJS).toDart) {
      throw UnsupportedError('当前浏览器不支持私有本地暂存。');
    }
    final root = await storage.getDirectory().toDart;
    final name = 'jx-p3-${web.window.crypto.randomUUID()}.mp4';
    Future<void> discard() async {
      try {
        await root.removeEntry(name).toDart;
      } catch (_) {}
    }

    try {
      final nativeFile = await root
          .getFileHandle(name, web.FileSystemGetFileOptions(create: true))
          .toDart;
      final output = await nativeFile.createWritable().toDart;
      final writer = output.getWriter();
      try {
        await for (final chunk in chunks) {
          await writer.write(chunk.toJS).toDart;
        }
        await writer.close().toDart;
      } catch (_) {
        try {
          await writer.abort().toDart;
        } catch (_) {}
        rethrow;
      } finally {
        writer.releaseLock();
      }
      final file = await nativeFile.getFile().toDart;
      return PrivateVideo._(web.URL.createObjectURL(file), remove: discard);
    } catch (_) {
      await discard();
      rethrow;
    }
  }

  Future<bool> save(String name, void Function() check) =>
      _saveUrl(url, name, check);

  static Future<bool> _saveUrl(String url, String name, void Function() check) async {
    check();
    final link = web.HTMLAnchorElement()
      ..href = url
      ..download = name;
    link.click();
    await Future<void>.delayed(const Duration(milliseconds: 250));
    return true;
  }

  Future<void> dispose() async {
    web.URL.revokeObjectURL(url);
    try {
      await controller.dispose();
    } finally {
      await remove?.call();
    }
  }
}
