import 'package:flutter/services.dart';

import '../account/account_api.dart';

const _channel = MethodChannel('jingjingshangri/portrait_jpeg');

Future<Uint8List> encodePortraitJpeg(
    Uint8List bytes,
    String media,
    ({int width, int height}) Function(int, int) dimensions,
    int byteLimit) async {
  try {
    final jpeg = await _channel.invokeMethod<Uint8List>('encode', {
      'bytes': bytes,
      'media': media,
    });
    if (jpeg == null) throw const AccountError(400, 'PORTRAIT_JPEG_OUTPUT');
    return jpeg;
  } on MissingPluginException {
    // Keep the previous desktop path for already compliant JPEGs.
    if (media == 'image/jpeg' && bytes.length <= byteLimit) return bytes;
    throw const AccountError(400, 'PORTRAIT_CODEC_UNAVAILABLE');
  } on PlatformException catch (e) {
    throw AccountError(400, e.code);
  }
}
