import 'dart:async';
import 'dart:js_interop';
import 'dart:js_interop_unsafe';
import 'dart:typed_data';

import 'package:web/web.dart' as web;

import '../account/account_api.dart';

Future<Uint8List> encodePortraitJpeg(
    Uint8List bytes,
    String media,
    ({int width, int height}) Function(int, int) dimensions,
    int byteLimit) async {
  if (!web.window.hasProperty('createImageBitmap'.toJS).toDart) {
    throw const AccountError(400, 'PORTRAIT_CODEC_UNAVAILABLE');
  }
  final source =
      web.Blob(<JSAny>[bytes.toJS].toJS, web.BlobPropertyBag(type: media));
  final web.ImageBitmap bitmap;
  try {
    bitmap = await web.window
        .createImageBitmap(
            source, web.ImageBitmapOptions(imageOrientation: 'from-image'))
        .toDart;
  } catch (_) {
    throw AccountError(
        400,
        media == 'image/heic'
            ? 'PORTRAIT_HEIC_UNAVAILABLE'
            : 'PORTRAIT_DECODE_FAILED');
  }
  final canvas = web.HTMLCanvasElement();
  try {
    final size = dimensions(bitmap.width, bitmap.height);
    canvas.width = size.width;
    canvas.height = size.height;
    final context = canvas.getContext(
        '2d', web.CanvasRenderingContext2DSettings(alpha: false));
    if (context == null) {
      throw const AccountError(400, 'PORTRAIT_CODEC_UNAVAILABLE');
    }
    final drawing = context as web.CanvasRenderingContext2D;
    drawing.fillStyle = '#fff'.toJS;
    drawing.fillRect(0, 0, size.width, size.height);
    drawing.drawImage(bitmap, 0, 0, size.width, size.height);
    for (final quality in [0.92, 0.82, 0.70, 0.55]) {
      final result = Completer<web.Blob?>();
      canvas.toBlob(
          ((web.Blob? blob) {
            result.complete(blob);
          }).toJS,
          'image/jpeg',
          quality.toJS);
      final jpeg = await result.future;
      if (jpeg == null || jpeg.size == 0 || jpeg.type != 'image/jpeg') break;
      if (jpeg.size <= byteLimit) {
        return (await jpeg.arrayBuffer().toDart).toDart.asUint8List();
      }
    }
    throw const AccountError(400, 'PORTRAIT_JPEG_OUTPUT');
  } finally {
    bitmap.close();
    canvas.width = canvas.height = 0;
  }
}
