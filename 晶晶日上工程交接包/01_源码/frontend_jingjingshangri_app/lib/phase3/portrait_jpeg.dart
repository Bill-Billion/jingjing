import 'dart:math';
import 'dart:typed_data';
import 'dart:ui' as ui;

import '../account/account_api.dart';
import 'phase3_file.dart';
import 'portrait_jpeg_native.dart'
    if (dart.library.js_interop) 'portrait_jpeg_web.dart' as platform;

const portraitSourceLimit = 20 * 1024 * 1024;
const portraitJpegLimit = 8 * 1024 * 1024;
const portraitMaxEdge = 3072;
const portraitExtensions = ['jpg', 'jpeg', 'png', 'webp', 'heic', 'heif'];

({int width, int height}) portraitDimensions(int width, int height) {
  if (width < 1 ||
      height < 1 ||
      width > 16384 ||
      height > 16384 ||
      width * height > 64000000) {
    throw const AccountError(400, 'PORTRAIT_SOURCE_DIMENSIONS');
  }
  final scale = min(1.0, portraitMaxEdge / max(width, height));
  return (
    width: max(1, (width * scale).round()),
    height: max(1, (height * scale).round())
  );
}

String portraitMedia(Uint8List bytes) {
  String chars(int start, int end) => end <= bytes.length
      ? String.fromCharCodes(bytes.sublist(start, end))
      : '';
  if (bytes.length >= 3 &&
      bytes[0] == 0xff &&
      bytes[1] == 0xd8 &&
      bytes[2] == 0xff) {
    return 'image/jpeg';
  }
  if (chars(0, 8) == '\x89PNG\r\n\x1a\n') return 'image/png';
  if (chars(0, 4) == 'RIFF' && chars(8, 12) == 'WEBP') return 'image/webp';
  if (chars(4, 8) == 'ftyp' &&
      const {'heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'mif1', 'msf1'}
          .contains(chars(8, 12))) {
    return 'image/heic';
  }
  throw const AccountError(400, 'PORTRAIT_SOURCE_FORMAT');
}

Future<Uint8List> normalizePortraitJpeg(Phase3File file) async {
  if (file.size < 1 || file.size > portraitSourceLimit) {
    throw const AccountError(400, 'PORTRAIT_SOURCE_SIZE');
  }
  final bytes = await file.read(0, file.size);
  if (bytes.length != file.size) {
    throw const AccountError(400, 'FILE_CHANGED');
  }
  final media = portraitMedia(bytes);
  final jpeg = await platform.encodePortraitJpeg(
      bytes, media, portraitDimensions, portraitJpegLimit);
  if (jpeg.isEmpty ||
      jpeg.length > portraitJpegLimit ||
      portraitMedia(jpeg) != 'image/jpeg') {
    throw const AccountError(400, 'PORTRAIT_JPEG_OUTPUT');
  }
  final buffer = await ui.ImmutableBuffer.fromUint8List(jpeg);
  try {
    final descriptor = await ui.ImageDescriptor.encoded(buffer);
    try {
      if (max(descriptor.width, descriptor.height) > portraitMaxEdge) {
        throw const AccountError(400, 'PORTRAIT_JPEG_OUTPUT');
      }
    } finally {
      descriptor.dispose();
    }
  } finally {
    buffer.dispose();
  }
  return jpeg;
}

String? portraitUploadError(String code) => const {
      'PORTRAIT_SOURCE_SIZE': '请选择不超过 20 MiB 的非空原图。',
      'PORTRAIT_SOURCE_DIMENSIONS': '原图分辨率超出本机处理范围。',
      'PORTRAIT_SOURCE_FORMAT': '原图格式无法核对，请选择 JPEG、PNG、WebP 或 HEIC/HEIF。',
      'PORTRAIT_HEIC_UNAVAILABLE':
          '此设备或浏览器无法解码这张 HEIC/HEIF。请保留原图，并导出 JPEG 后选用。',
      'PORTRAIT_CODEC_UNAVAILABLE': '此设备或浏览器无法转换参考图，请在支持本机转换的客户端重试。',
      'PORTRAIT_DECODE_FAILED': '无法解码所选原图，请核对文件。',
      'PORTRAIT_JPEG_OUTPUT': '未生成长边不超过 3072 像素、8 MiB 以内的 JPEG。',
      'PORTRAIT_PENDING_OTHER_FIELD': '另一处材料上传结果待核对，请回到原上传位置。',
    }[code];
